import { Router } from 'express';
import { z } from 'zod';
import {
  accuracyMetrics, consumeBatches, findCropProfile, forecastReservoir, harvestPlan, nextOccurrence, serviceStatus,
  straightLineDepreciation, waterBalanceStep,
} from '@farmtwin/simulation-engine';
import { authenticate } from '../middleware';
import { CropCycle, FarmPlot, WeatherRecord } from '../models';
import { forecastRainfallMm } from '../services/farm.service';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import {
  assertSameFarm, date, farmContext, farmModel, farmResource, id, money, oid, optionalId, ownedDoc, recordExpense, withTransaction,
  type Ctx, type Doc,
} from './core';

const str = (max = 120) => z.string().trim().max(max);
const qty = z.coerce.number().positive().max(10_000_000);

/* ───────────── Inventory ───────────── */
const ITEM_CATEGORIES = ['seed', 'fertilizer', 'supply', 'packaging', 'fuel', 'spare_part', 'harvest'] as const;
const EXPENSE_FOR: Record<string, string> = { seed: 'seeds', fertilizer: 'fertilizers', fuel: 'machinery', spare_part: 'equipment_maintenance' };

export const Supplier = farmModel('Supplier', { name: { type: String, required: true }, phone: String, email: String, notes: String });
export const InventoryItem = farmModel('InventoryItem', {
  name: { type: String, required: true }, category: { type: String, enum: ITEM_CATEGORIES, required: true },
  unit: { type: String, default: 'kg' }, quantity: { type: Number, default: 0, min: 0 }, reorderLevel: { type: Number, default: 0, min: 0 },
  storageLocation: String, supplierId: oid('Supplier'), stockValue: { type: Number, default: 0, min: 0 },
  batches: [{ _id: false, batchNo: String, quantity: Number, expiryDate: Date, unitCost: Number }],
});
export const InventoryTransaction = farmModel('InventoryTransaction', {
  itemId: oid('InventoryItem', true), type: { type: String, enum: ['in', 'out'], required: true }, quantity: { type: Number, required: true },
  value: Number, batchNo: String, reason: String, sourceType: String, sourceId: String,
}, [[{ itemId: 1, createdAt: -1 }]]);

export interface Movement {
  type: 'in' | 'out'; quantity: number; unitCost?: number; batchNo?: string; expiryDate?: Date; reason?: string;
  sourceType?: string; sourceId?: string;
}

/** The only way stock changes. Stock can never go negative and every change is logged. */
export async function moveStock(ctx: Ctx, itemId: string, move: Movement) {
  return withTransaction(async (session) => {
    const item: Doc = await InventoryItem.findOne({ _id: itemId, farmId: ctx.farm._id }).session(session);
    if (!item) throw ApiError.notFound('Inventory item not found');
    const batches = item.batches.map((b: Doc) => ({ batchNo: b.batchNo, quantity: b.quantity, expiryDate: b.expiryDate, unitCost: b.unitCost }));
    let value: number;
    if (move.type === 'in') {
      const unitCost = move.unitCost ?? 0;
      batches.push({ batchNo: move.batchNo || `B${Date.now().toString(36)}`, quantity: move.quantity, expiryDate: move.expiryDate, unitCost });
      item.batches = batches;
      value = move.quantity * unitCost;
    } else {
      const used = consumeBatches(batches, move.quantity);
      if (!used) throw ApiError.conflict(`Only ${item.quantity} ${item.unit} of ${item.name} in stock`);
      item.batches = used.batches;
      value = used.value;
    }
    item.quantity = Number(item.batches.reduce((s: number, b: Doc) => s + b.quantity, 0).toFixed(3));
    item.stockValue = Number(item.batches.reduce((s: number, b: Doc) => s + b.quantity * b.unitCost, 0).toFixed(2));
    await item.save({ session });
    await InventoryTransaction.create(
      [{ farmId: ctx.farm._id, createdBy: ctx.user.sub, itemId, type: move.type, quantity: move.quantity, value, batchNo: move.batchNo, reason: move.reason, sourceType: move.sourceType, sourceId: move.sourceId }],
      { session: session ?? undefined }
    );
    return item;
  });
}

export const supplierRouter = farmResource({
  model: Supplier, search: ['name'],
  schema: z.object({ name: str().min(2), phone: str(30).optional(), email: z.string().email().optional().or(z.literal('')), notes: str(500).optional() }),
});

function presentItem(item: Doc) {
  const soon = Date.now() + 30 * 86_400_000;
  return {
    ...item.toObject(),
    lowStock: item.quantity <= item.reorderLevel,
    expiringSoon: item.batches.some((b: Doc) => b.expiryDate && b.expiryDate.getTime() < soon),
  };
}

export const inventoryRouter = farmResource({
  model: InventoryItem, filters: ['category'], search: ['name'], refs: { supplierId: Supplier }, present: presentItem,
  schema: z.object({
    name: str().min(2), category: z.enum(ITEM_CATEGORIES), unit: str(12).default('kg'), reorderLevel: z.coerce.number().min(0).default(0),
    storageLocation: str().optional(), supplierId: optionalId,
  }),
  beforeDelete: async (item) => {
    if (item.quantity > 0) throw ApiError.conflict('Stock out the remaining quantity before deleting this item');
    await InventoryTransaction.deleteMany({ itemId: item._id });
  },
  extend: (router) => {
    router.get('/movements', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const rows = await InventoryTransaction.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(200).populate('itemId', 'name unit');
      sendSuccess(res, rows);
    }));
    router.post('/:id/movements', asyncHandler(async (req, res) => {
      const { ctx } = await ownedDoc(InventoryItem, req.params.id, req.user!, true);
      const body = z.object({
        type: z.enum(['in', 'out']), quantity: qty, unitCost: money.optional(), batchNo: str(40).optional(),
        expiryDate: date.optional(), reason: str(200).optional(), recordExpense: z.boolean().default(false),
      }).parse(req.body);
      const item = await moveStock(ctx, req.params.id, body);
      if (body.recordExpense && body.type === 'in') {
        await recordExpense(ctx, {
          category: EXPENSE_FOR[item.category] ?? 'other', amount: body.quantity * (body.unitCost ?? 0),
          description: `Purchase: ${body.quantity} ${item.unit} ${item.name}`,
        });
      }
      sendSuccess(res, presentItem(item));
    }));
  },
});

/* ───────────── Equipment ───────────── */
const EQUIPMENT_TYPES = ['tractor', 'harvester', 'water_pump', 'sprayer', 'irrigation', 'solar_pump', 'drone', 'other'] as const;
export const Equipment = farmModel('Equipment', {
  name: { type: String, required: true }, type: { type: String, enum: EQUIPMENT_TYPES, required: true },
  status: { type: String, enum: ['available', 'in_use', 'maintenance', 'retired'], default: 'available' },
  purchaseCost: { type: Number, default: 0 }, salvageValue: { type: Number, default: 0 }, usefulLifeYears: { type: Number, default: 10 },
  purchaseDate: { type: Date, default: Date.now }, rentalCostPerDay: { type: Number, default: 0 },
  serviceIntervalDays: Number, lastServiceDate: Date,
});
export const MaintenanceRecord = farmModel('MaintenanceRecord', {
  equipmentId: oid('Equipment', true), kind: { type: String, enum: ['usage', 'fuel', 'maintenance', 'repair', 'rental'], required: true },
  date: { type: Date, default: Date.now }, hours: { type: Number, default: 0 }, fuelLiters: { type: Number, default: 0 },
  cost: { type: Number, default: 0 }, notes: String,
}, [[{ equipmentId: 1, date: -1 }]]);

const equipmentSchema = z.object({
  name: str().min(2), type: z.enum(EQUIPMENT_TYPES), status: z.enum(['available', 'in_use', 'maintenance', 'retired']).default('available'),
  purchaseCost: money.default(0), salvageValue: money.default(0), usefulLifeYears: z.coerce.number().min(1).max(50).default(10),
  purchaseDate: date.default(() => new Date()), rentalCostPerDay: money.default(0),
  serviceIntervalDays: z.coerce.number().int().min(1).max(3650).optional(), lastServiceDate: date.optional(),
});

export const equipmentRouter = farmResource({
  model: Equipment, schema: equipmentSchema, filters: ['type', 'status'], search: ['name'],
  present: (e) => ({
    ...e.toObject(),
    depreciation: straightLineDepreciation(e.purchaseCost, e.salvageValue, e.usefulLifeYears, e.purchaseDate),
    service: serviceStatus(e.lastServiceDate, e.serviceIntervalDays),
  }),
  beforeDelete: async (e) => void (await MaintenanceRecord.deleteMany({ equipmentId: e._id })),
});

export const maintenanceRouter = farmResource({
  model: MaintenanceRecord, refs: { equipmentId: Equipment }, filters: ['equipmentId', 'kind'], sort: { date: -1 },
  schema: z.object({
    equipmentId: id, kind: z.enum(['usage', 'fuel', 'maintenance', 'repair', 'rental']), date: date.default(() => new Date()),
    hours: z.coerce.number().min(0).max(10000).default(0), fuelLiters: z.coerce.number().min(0).max(100000).default(0),
    cost: money.default(0), notes: str(500).optional(),
  }),
  afterCreate: async (log, ctx) => {
    const equipment: Doc = await Equipment.findById(log.equipmentId);
    if (log.kind === 'maintenance') equipment.lastServiceDate = log.date;
    await equipment.save();
    const category = log.kind === 'maintenance' || log.kind === 'repair' ? 'equipment_maintenance' : 'machinery';
    await recordExpense(ctx, { category, amount: log.cost, date: log.date, description: `${equipment.name}: ${log.kind}` });
  },
});

/* ───────────── Workforce and tasks ───────────── */
export const Worker = farmModel('Worker', {
  name: { type: String, required: true }, phone: String, role: String, dailyWage: { type: Number, default: 0 },
  employment: { type: String, enum: ['permanent', 'seasonal', 'daily'], default: 'daily' },
  availableDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] }, active: { type: Boolean, default: true },
});
export const Attendance = farmModel('Attendance', {
  workerId: oid('Worker', true), date: { type: Date, required: true }, status: { type: String, enum: ['present', 'half', 'absent'], required: true },
  hours: { type: Number, default: 8 }, wage: { type: Number, default: 0 }, postedToExpenses: { type: Boolean, default: false },
}, [[{ workerId: 1, date: 1 }, { unique: true }]]);
export const FarmTask = farmModel('FarmTask', {
  title: { type: String, required: true }, type: { type: String, default: 'other' }, status: { type: String, enum: ['todo', 'in_progress', 'done'], default: 'todo' },
  dueDate: { type: Date, required: true }, plotId: oid('FarmPlot'), assigneeIds: [{ type: String }],
  recurrence: { type: String, enum: ['none', 'daily', 'weekly', 'monthly'], default: 'none' }, completedAt: Date,
  consumables: [{ _id: false, itemId: String, quantity: Number }], notes: String,
}, [[{ farmId: 1, status: 1, dueDate: 1 }]]);

/** Phone numbers and wages are visible only to people who can edit the farm. */
function presentWorker(w: Doc, ctx: Ctx) {
  const value = w.toObject();
  if (!ctx.canEdit) { delete value.phone; delete value.dailyWage; }
  return value;
}
export const workerRouter = farmResource({
  model: Worker, present: presentWorker, search: ['name'],
  schema: z.object({
    name: str().min(2), phone: str(30).optional(), role: str(60).optional(), dailyWage: money.default(0),
    employment: z.enum(['permanent', 'seasonal', 'daily']).default('daily'),
    availableDays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5, 6]), active: z.boolean().default(true),
  }),
  beforeDelete: async (w) => {
    await Attendance.deleteMany({ workerId: w._id });
    await FarmTask.updateMany({ farmId: w.farmId }, { $pull: { assigneeIds: w._id.toString() } });
  },
});

export const attendanceRouter = farmResource({
  model: Attendance, refs: { workerId: Worker }, filters: ['workerId'], sort: { date: -1 },
  present: (a, ctx) => { const v = a.toObject(); if (!ctx.canEdit) delete v.wage; return v; },
  schema: z.object({ workerId: id, date, status: z.enum(['present', 'half', 'absent']), hours: z.coerce.number().min(0).max(24).default(8) }),
  prepare: async (data, _ctx, existing) => {
    const workerId = data.workerId ?? existing.workerId;
    const day = new Date(data.date ?? existing.date);
    day.setUTCHours(0, 0, 0, 0);
    data.date = day;
    const status = data.status ?? existing.status;
    if (existing?.postedToExpenses) throw ApiError.conflict('Wages for this day are already posted to expenses');
    if (await Attendance.exists({ workerId, date: day, _id: { $ne: existing?._id } })) throw ApiError.conflict('Attendance is already recorded for that day');
    const worker: Doc = await Worker.findById(workerId);
    data.wage = status === 'present' ? worker.dailyWage : status === 'half' ? worker.dailyWage / 2 : 0;
    if (status === 'absent') data.hours = 0;
  },
  extend: (router) => {
    router.post('/post-wages', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.body?.farmId, req.user!, true);
      const claim = new Date().getTime().toString();
      // Claim the rows first so two requests can never post the same wages twice.
      const rows: Doc[] = [];
      for (;;) {
        const row = await Attendance.findOneAndUpdate({ farmId: ctx.farm._id, postedToExpenses: false, wage: { $gt: 0 } }, { $set: { postedToExpenses: true } });
        if (!row) break;
        rows.push(row);
      }
      const total = rows.reduce((s, r) => s + r.wage, 0);
      await recordExpense(ctx, { category: 'labour', amount: total, description: `Wages for ${rows.length} attendance entries (#${claim.slice(-6)})` });
      sendSuccess(res, { entries: rows.length, total });
    }));
  },
});

const taskSchema = z.object({
  title: str(160).min(2), type: z.enum(['sowing', 'irrigation', 'harvesting', 'maintenance', 'transport', 'other']).default('other'),
  status: z.enum(['todo', 'in_progress', 'done']).default('todo'), dueDate: date, plotId: optionalId,
  assigneeIds: z.array(id).max(30).default([]), recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).default('none'),
  consumables: z.array(z.object({ itemId: id, quantity: qty })).max(20).default([]), notes: str(1000).optional(),
});

/** Completing a task consumes its supplies and schedules the next occurrence. */
export async function completeTask(task: Doc, ctx: Ctx) {
  for (const use of task.consumables) {
    await moveStock(ctx, use.itemId, { type: 'out', quantity: use.quantity, reason: `Task: ${task.title}`, sourceType: 'task', sourceId: task._id.toString() });
  }
  task.completedAt = new Date();
  await task.save();
  if (task.recurrence !== 'none') {
    const { _id, createdAt, updatedAt, completedAt, __v, ...copy } = task.toObject();
    await FarmTask.create({ ...copy, status: 'todo', dueDate: nextOccurrence(task.dueDate, task.recurrence) });
  }
}

async function checkStock(data: Record<string, any>, ctx: Ctx, existing?: Doc) {
  if (existing?.completedAt && data.status && data.status !== 'done') throw ApiError.conflict('A completed task cannot be reopened');
  const completing = data.status === 'done' && !existing?.completedAt;
  const uses = data.consumables ?? existing?.consumables ?? [];
  const needed = new Map<string, number>();
  for (const u of uses) needed.set(u.itemId, (needed.get(u.itemId) ?? 0) + u.quantity);
  for (const [itemId, quantity] of needed) {
    const item: Doc = await InventoryItem.findOne({ _id: itemId, farmId: ctx.farm._id });
    if (!item) throw ApiError.badRequest('A consumable does not belong to this farm');
    if (completing && item.quantity < quantity) throw ApiError.conflict(`Not enough ${item.name} in stock to complete this task`);
  }
}

export const taskRouter = farmResource({
  model: FarmTask, refs: { assigneeIds: Worker }, filters: ['status', 'type'], search: ['title'], sort: { dueDate: 1 },
  schema: taskSchema, prepare: checkStock,
  afterCreate: async (task, ctx) => { if (task.status === 'done') await completeTask(task, ctx); },
  afterUpdate: async (task, ctx) => { if (task.status === 'done' && !task.completedAt) await completeTask(task, ctx); },
});

/* ───────────── Water reservoirs ───────────── */
export const WaterReservoir = farmModel('WaterReservoir', {
  name: { type: String, required: true }, type: { type: String, default: 'tank' }, capacityLiters: { type: Number, required: true, min: 1 },
  levelLiters: { type: Number, default: 0, min: 0 }, surfaceAreaM2: { type: Number, default: 0 }, catchmentAreaM2: { type: Number, default: 0 },
  runoffCoefficient: { type: Number, default: 0.6 }, leakageLitersPerDay: { type: Number, default: 0 }, rechargeLitersPerDay: { type: Number, default: 0 },
  pumpRateLpm: { type: Number, default: 200 }, pumpOn: { type: Boolean, default: true },
  allocations: [{ _id: false, plotId: String, percent: Number }],
  history: [{ _id: false, at: Date, level: Number, inflow: Number, outflow: Number, evaporation: Number, leakage: Number, overflow: Number, shortfall: Number }],
});

export const reservoirRouter = farmResource({
  model: WaterReservoir, search: ['name'],
  schema: z.object({
    name: str().min(2), type: z.enum(['pond', 'tank', 'well', 'borewell', 'rainwater', 'irrigation']).default('tank'),
    capacityLiters: qty, levelLiters: z.coerce.number().min(0).default(0), surfaceAreaM2: z.coerce.number().min(0).max(1e6).default(0),
    catchmentAreaM2: z.coerce.number().min(0).max(1e7).default(0), runoffCoefficient: z.coerce.number().min(0).max(1).default(0.6),
    leakageLitersPerDay: z.coerce.number().min(0).max(1e7).default(0), rechargeLitersPerDay: z.coerce.number().min(0).max(1e7).default(0),
    pumpRateLpm: z.coerce.number().min(0).max(1e6).default(200), pumpOn: z.boolean().default(true),
    allocations: z.array(z.object({ plotId: id, percent: z.number().min(0).max(100) })).max(50).default([]),
  }),
  prepare: async (data, ctx, existing) => {
    const capacity = data.capacityLiters ?? existing?.capacityLiters;
    if ((data.levelLiters ?? existing?.levelLiters ?? 0) > capacity) throw ApiError.badRequest('Water level cannot exceed capacity');
    const allocations = data.allocations ?? [];
    if (allocations.reduce((s: number, a: Doc) => s + a.percent, 0) > 100) throw ApiError.badRequest('Allocations cannot exceed 100%');
    await assertSameFarm(ctx.farm._id, { plotId: allocations.map((a: Doc) => a.plotId) }, { plotId: FarmPlot as never });
  },
  extend: (router) => {
    const day = z.object({ demandLiters: z.coerce.number().min(0).max(1e8).default(0), rainfallMm: z.coerce.number().min(0).max(500).default(0), temperatureC: z.coerce.number().min(-5).max(55).default(32), days: z.coerce.number().int().min(1).max(120).default(30) });
    // Read-only projection.
    router.get('/:id/forecast', asyncHandler(async (req, res) => {
      const { doc, ctx } = await ownedDoc(WaterReservoir, req.params.id, req.user!);
      const q = day.parse(req.query);
      const weather = await WeatherRecord.findOne({ farmId: ctx.farm._id }).sort({ recordedAt: -1 }).lean();
      const rain = ((weather?.forecast ?? []) as Array<{ rainfallMm?: number }>).map((d) => d.rainfallMm ?? 0);
      const demand = doc.pumpOn ? Math.min(q.demandLiters, doc.pumpRateLpm * 60 * 24) : 0;
      sendSuccess(res, forecastReservoir(doc.toObject(), q.days, demand, rain, q.temperatureC));
    }));
    // Advances one simulated day and stores the result.
    router.post('/:id/step', asyncHandler(async (req, res) => {
      const { doc } = await ownedDoc(WaterReservoir, req.params.id, req.user!, true);
      const q = day.parse(req.body);
      const demand = doc.pumpOn ? Math.min(q.demandLiters, doc.pumpRateLpm * 60 * 24) : 0;
      const result = waterBalanceStep(doc, { rainfallMm: q.rainfallMm, temperatureC: q.temperatureC, demandLiters: demand });
      doc.levelLiters = result.level;
      doc.history = [...doc.history, { at: new Date(), ...result }].slice(-90);
      await doc.save();
      const allocation = doc.allocations.map((a: Doc) => ({ plotId: a.plotId, liters: Math.round((result.outflow * a.percent) / 100) }));
      sendSuccess(res, { reservoir: doc, result, allocation });
    }));
  },
});

/* ───────────── Harvest ───────────── */
export const HarvestRecord = farmModel('HarvestRecord', {
  plotId: oid('FarmPlot'), cropName: { type: String, required: true }, harvestDate: { type: Date, required: true },
  actualYieldKg: { type: Number, required: true, min: 0 }, estimatedYieldKg: { type: Number, default: 0 }, modelVersion: String,
  postHarvestCost: { type: Number, default: 0 }, storageLocation: String, transport: String, notes: String,
});

export const harvestRouter: Router = farmResource({
  model: HarvestRecord, filters: ['cropName'], sort: { harvestDate: -1 },
  schema: z.object({
    plotId: id, harvestDate: date, actualYieldKg: z.coerce.number().min(0).max(1e8), postHarvestCost: money.default(0),
    storageLocation: str().optional(), transport: str().optional(), notes: str(500).optional(), addToInventory: z.boolean().default(false),
  }),
  prepare: async (data, _ctx, existing) => {
    if (existing) { delete data.plotId; delete data.addToInventory; return; }
    const plot = await FarmPlot.findById(data.plotId);
    if (!plot) throw ApiError.badRequest('Plot not found');
    // Keep the estimate as it stood at harvest so accuracy can be judged later.
    data.cropName = plot.cropName;
    data.estimatedYieldKg = plot.estimatedYieldKg;
    data.modelVersion = 'heuristic-1';
  },
  afterCreate: async (record, ctx, data) => {
    await recordExpense(ctx, { category: 'transportation', amount: record.postHarvestCost, date: record.harvestDate, cropName: record.cropName, description: `Post-harvest: ${record.cropName}` });
    if (data.addToInventory && record.actualYieldKg > 0) {
      const item: Doc = (await InventoryItem.findOne({ farmId: ctx.farm._id, category: 'harvest', name: record.cropName })) ??
        (await InventoryItem.create({ farmId: ctx.farm._id, name: record.cropName, category: 'harvest', unit: 'kg', storageLocation: record.storageLocation }));
      await moveStock(ctx, item._id.toString(), { type: 'in', quantity: record.actualYieldKg, reason: 'Harvest', sourceType: 'harvest', sourceId: record._id.toString() });
    }
  },
  extend: (router) => {
    router.get('/plan', authenticate, asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const [plots, cycles, rain] = await Promise.all([
        FarmPlot.find({ farmId: ctx.farm._id }),
        CropCycle.find({ farmId: ctx.farm._id, status: 'active' }),
        forecastRainfallMm(ctx.farm._id.toString()),
      ]);
      const plan = plots.map((plot) => {
        const cycle = cycles.find((c) => c.plotId.toString() === plot._id.toString());
        const maturity = cycle?.expectedHarvestAt ?? new Date(Date.now() + ((100 - plot.growthPercent) / 100) * findCropProfile(plot.cropName).growthDurationDays * 86_400_000);
        return {
          plotId: plot._id, plotName: plot.name, cropName: plot.cropName, expectedHarvestAt: maturity, expectedYieldKg: plot.estimatedYieldKg,
          ...harvestPlan({ cropName: plot.cropName, areaAcres: plot.areaInAcres, growthPercent: plot.growthPercent, soilMoisture: plot.soilMoisture, expectedYieldKg: plot.estimatedYieldKg, forecastRainMm: rain }),
        };
      }).sort((a, b) => a.expectedHarvestAt.getTime() - b.expectedHarvestAt.getTime());
      sendSuccess(res, plan);
    }));
    router.get('/accuracy', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const rows: Doc[] = await HarvestRecord.find({ farmId: ctx.farm._id, estimatedYieldKg: { $gt: 0 } });
      sendSuccess(res, {
        metrics: accuracyMetrics(rows.map((r) => ({ estimated: r.estimatedYieldKg, actual: r.actualYieldKg }))),
        points: rows.map((r) => ({ cropName: r.cropName, date: r.harvestDate, estimated: r.estimatedYieldKg, actual: r.actualYieldKg, residual: r.estimatedYieldKg - r.actualYieldKg })),
      });
    }));
  },
});

export const operationsRoutes: Array<[string, Router]> = [
  ['/suppliers', supplierRouter], ['/inventory', inventoryRouter], ['/equipment', equipmentRouter], ['/equipment-logs', maintenanceRouter],
  ['/workers', workerRouter], ['/attendance', attendanceRouter], ['/tasks', taskRouter], ['/reservoirs', reservoirRouter], ['/harvests', harvestRouter],
];
