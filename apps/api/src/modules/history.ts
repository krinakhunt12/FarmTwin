/** Farm Time Machine (read-only replay) and farm version control. */
import { Router } from 'express';
import { Schema } from 'mongoose';
import { z } from 'zod';
import { diffPlots, estimateConfiguration, farmingSeason, PLOT_PARAMS, type PlotParams } from '@farmtwin/simulation-engine';
import { authenticate, writeAuditLog } from '../middleware';
import { Expense, Farm, FarmPlot, IrrigationLog, SensorReading, Simulation } from '../models';
import { applyPlotUpdate } from '../services/plots.service';
import { tickHooks } from '../simulation/hooks';
import { emitFarmEvent } from '../sockets';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { date, farmContext, farmModel, id, ownedDoc, type Ctx, type Doc } from './core';
import { DisasterScenario } from './simulations';

const Mixed = Schema.Types.Mixed;
const DAY = 86_400_000;
const MAX_SNAPSHOTS = 600;

/* ───────────── Snapshots and replay ───────────── */
export const FarmSnapshot = farmModel('FarmSnapshot', {
  takenAt: { type: Date, default: Date.now }, label: String, kind: { type: String, enum: ['auto', 'manual'], default: 'auto' },
  simDay: Number, tankPercent: Number, weather: Mixed, plots: [Mixed],
}, [[{ farmId: 1, takenAt: -1 }]]);

export async function captureSnapshot(farmId: string, kind: 'auto' | 'manual', label?: string) {
  const [farm, plots, reading, sim] = await Promise.all([
    Farm.findById(farmId), FarmPlot.find({ farmId }), SensorReading.findOne({ farmId }).sort({ timestamp: -1 }), Simulation.findOne({ farmId }),
  ]);
  if (!farm) return null;
  const snapshot = await FarmSnapshot.create({
    farmId, kind, label, simDay: Math.floor((sim?.simulatedHoursTotal ?? 0) / 24), tankPercent: farm.currentTankLevelPercent,
    weather: reading ? { airTemperature: reading.airTemperature, humidity: reading.humidity, rainfall: reading.rainfall, soilMoisture: reading.soilMoisture } : null,
    plots: plots.map((p) => ({
      plotId: p.id, name: p.name, cropName: p.cropName, gridX: p.gridX, gridY: p.gridY, gridW: p.gridW, gridH: p.gridH,
      growthPercent: p.growthPercent, stage: p.growthStage, stress: p.stressScore, moisture: p.soilMoisture, health: p.healthStatus, yieldKg: p.estimatedYieldKg,
    })),
  });
  // Retention: automatic snapshots are capped per farm; manual ones are kept.
  const excess = await FarmSnapshot.find({ farmId, kind: 'auto' }).sort({ takenAt: -1 }).skip(MAX_SNAPSHOTS).select('_id');
  if (excess.length) await FarmSnapshot.deleteMany({ _id: { $in: excess.map((d: Doc) => d._id) } });
  return snapshot;
}

tickHooks.push(async ({ farmId, simDay, previousSimDay }) => {
  if (simDay !== previousSimDay || !(await FarmSnapshot.exists({ farmId }))) await captureSnapshot(farmId, 'auto');
});

/** Averages and totals for one window of recorded history. */
async function periodStats(farmId: unknown, from: Date, to: Date) {
  const window = { $gte: from, $lt: to };
  const [readings, irrigation, expenses, last] = await Promise.all([
    SensorReading.aggregate([{ $match: { farmId, timestamp: window } }, { $group: { _id: null, n: { $sum: 1 }, moisture: { $avg: '$soilMoisture' }, temp: { $avg: '$airTemperature' }, rain: { $sum: '$rainfall' } } }]),
    IrrigationLog.aggregate([{ $match: { farmId, executedAt: window } }, { $group: { _id: null, n: { $sum: 1 }, liters: { $sum: '$volumeLiters' } } }]),
    Expense.aggregate([{ $match: { farmId, date: window } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    FarmSnapshot.findOne({ farmId, takenAt: window }).sort({ takenAt: -1 }) as Promise<Doc>,
  ]);
  const r = readings[0];
  const plots: Doc[] = last?.plots ?? [];
  const avg = (key: string) => (plots.length ? Math.round((plots.reduce((s, p) => s + p[key], 0) / plots.length) * 10) / 10 : null);
  return {
    from, to, readings: r?.n ?? 0,
    avgMoisture: r ? Math.round(r.moisture * 10) / 10 : null, avgTemperature: r ? Math.round(r.temp * 10) / 10 : null,
    rainfallMm: r ? Math.round(r.rain * 10) / 10 : null,
    irrigationEvents: irrigation[0]?.n ?? 0, irrigationLiters: Math.round(irrigation[0]?.liters ?? 0),
    expensesInr: Math.round(expenses[0]?.total ?? 0), endGrowthPercent: avg('growthPercent'), endStress: avg('stress'),
  };
}

function periods(mode: 'day' | 'week' | 'season', now: Date) {
  if (mode !== 'season') {
    const span = mode === 'day' ? DAY : 7 * DAY;
    const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
    const start = mode === 'day' ? startToday : new Date(now.getTime() - span);
    return { current: [start, now], previous: [new Date(start.getTime() - span), start] } as const;
  }
  // Walk back month by month to the start of this season and of the one before it.
  const startOfSeason = (at: Date) => {
    let cursor = new Date(at.getFullYear(), at.getMonth(), 1);
    while (farmingSeason(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1)) === farmingSeason(at)) cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
    return cursor;
  };
  const current = startOfSeason(now);
  return { current: [current, now], previous: [startOfSeason(new Date(current.getTime() - DAY)), current] } as const;
}

export const timelineRouter = Router();
timelineRouter.use(authenticate);

// Every GET here is read-only: replay never changes the farm.
timelineRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const q = z.object({ from: date.optional(), to: date.optional() }).parse(req.query);
  const to = q.to ? new Date(q.to.getTime() + DAY) : new Date(Date.now() + DAY);
  const from = q.from ?? new Date(to.getTime() - 91 * DAY);
  const window = { $gte: from, $lt: to };
  const farmId = ctx.farm._id;
  const [snapshots, irrigations, rain, expenses] = await Promise.all([
    FarmSnapshot.find({ farmId, takenAt: window }).sort({ takenAt: -1 }).limit(MAX_SNAPSHOTS),
    IrrigationLog.find({ farmId, executedAt: window }).sort({ executedAt: -1 }).limit(300),
    SensorReading.find({ farmId, timestamp: window, rainfall: { $gt: 0.5 } }).sort({ timestamp: -1 }).limit(200),
    Expense.find({ farmId, date: window }).sort({ date: -1 }).limit(300),
  ]);
  sendSuccess(res, {
    snapshots: snapshots.reverse(),
    irrigations: irrigations.map((i) => ({ at: i.executedAt, plotId: i.plotId, liters: i.volumeLiters, before: i.moistureBefore, after: i.moistureAfter, source: i.source })),
    weather: rain.map((r) => ({ at: r.timestamp, rainfallMm: r.rainfall })),
    expenses: expenses.map((e) => ({ at: e.date, amount: e.amount, category: e.category, description: e.description })),
  });
}));

timelineRouter.get('/compare', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const mode = z.enum(['day', 'week', 'season']).parse(req.query.mode ?? 'week');
  const p = periods(mode, new Date());
  const [current, previous, disasters] = await Promise.all([
    periodStats(ctx.farm._id, p.current[0], p.current[1]),
    periodStats(ctx.farm._id, p.previous[0], p.previous[1]),
    DisasterScenario.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(5) as Promise<Doc[]>,
  ]);
  sendSuccess(res, {
    mode, current, previous,
    disasters: disasters.map((d) => ({ name: d.name, type: d.type, before: d.result.baseline, after: d.result.disaster, simulated: true })),
  });
}));

timelineRouter.post('/snapshot', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const label = z.string().trim().max(80).optional().parse(req.body.label);
  sendSuccess(res, await captureSnapshot(ctx.farm.id, 'manual', label), 201);
}));

/* ───────────── Versions and experiment branches ───────────── */
export const FarmVersion = farmModel('FarmVersion', {
  name: { type: String, required: true }, branch: { type: String, required: true }, notes: String,
  parentId: { type: Schema.Types.ObjectId, default: null }, plots: [Mixed], settings: Mixed,
}, [[{ farmId: 1, branch: 1, createdAt: -1 }]]);

async function liveConfig(ctx: Ctx) {
  const plots = await FarmPlot.find({ farmId: ctx.farm._id }).sort({ createdAt: 1 });
  return {
    plots: plots.map((p) => ({ plotId: p.id, name: p.name, areaAcres: p.areaInAcres, ...Object.fromEntries(PLOT_PARAMS.map((k) => [k, p.get(k)])) })) as unknown as Array<PlotParams & { areaAcres: number }>,
    settings: { irrigationMethod: ctx.farm.irrigationMethod, autoIrrigation: ctx.farm.autoIrrigation },
  };
}

const toAcres = (p: Doc, bigha: number) => Number(p.area) * (p.areaUnit === 'hectare' ? 2.47105 : p.areaUnit === 'bigha' ? bigha : 1);
const estimate = (plots: Doc[], bigha: number) => estimateConfiguration(plots.map((p) => ({ cropName: p.cropName, areaAcres: toAcres(p, bigha), irrigationMethod: p.irrigationMethod })));

const name = z.string().trim().min(1).max(80);
const editSchema = z.object({
  plotId: id,
  field: z.enum(['cropName', 'area', 'irrigationMethod', 'soilType']),
  value: z.union([z.string().max(60), z.number().positive().max(100000)]),
});
const VALUE_SCHEMAS: Record<string, z.ZodTypeAny> = {
  cropName: z.string().min(2).max(60), area: z.coerce.number().min(0.05).max(100000),
  irrigationMethod: z.enum(['drip', 'sprinkler', 'flood', 'manual']),
  soilType: z.enum(['black_cotton', 'alluvial', 'sandy_loam', 'red_loam', 'clay_loam', 'sandy', 'saline']),
};

/** Writes chosen version values onto the live farm, after checking the whole result fits. */
async function applyToLive(ctx: Ctx, version: Doc, picks: Array<{ plotId: string; field: string }>) {
  const plots = await FarmPlot.find({ farmId: ctx.farm._id });
  const changes = new Map<string, Record<string, unknown>>();
  for (const pick of picks) {
    const wanted = version.plots.find((p: Doc) => p.plotId === pick.plotId);
    if (!wanted || !(PLOT_PARAMS as readonly string[]).includes(pick.field)) continue;
    if (!plots.some((p) => p.id === pick.plotId)) continue;
    changes.set(pick.plotId, { ...changes.get(pick.plotId), [pick.field]: wanted[pick.field] });
  }
  const total = plots.reduce((s, p) => s + toAcres({ area: p.area, areaUnit: p.areaUnit, ...changes.get(p.id) }, ctx.farm.bighaToAcre), 0);
  if (total > ctx.farm.areaInAcres * 1.01) throw ApiError.badRequest('The merged plots would be larger than the farm');
  await FarmVersion.create({ farmId: ctx.farm._id, createdBy: ctx.user.sub, name: `Backup before "${version.name}"`, branch: 'Backups', parentId: version._id, ...(await liveConfig(ctx)) });
  for (const [plotId, change] of changes) await applyPlotUpdate(ctx.farm, plots.find((p) => p.id === plotId)!, change, false);
  emitFarmEvent(ctx.farm.id, 'farm:updated', { farmId: ctx.farm.id, updatedAt: new Date().toISOString() });
  return changes.size;
}

export const versionRouter = Router();
versionRouter.use(authenticate);

versionRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const versions: Doc[] = await FarmVersion.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(200);
  sendSuccess(res, versions.map((v) => ({ ...v.toObject(), estimate: estimate(v.plots, ctx.farm.bighaToAcre) })));
}));

versionRouter.post('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const body = z.object({ name, branch: name.default('Original Farm'), notes: z.string().max(1000).optional(), fromVersionId: id.optional(), edits: z.array(editSchema).max(100).default([]) }).parse(req.body);
  let config: { plots: Doc[]; settings: unknown } = await liveConfig(ctx);
  if (body.fromVersionId) {
    const parent: Doc = await FarmVersion.findOne({ _id: body.fromVersionId, farmId: ctx.farm._id });
    if (!parent) throw ApiError.badRequest('fromVersionId does not belong to this farm');
    config = { plots: parent.toObject().plots, settings: parent.settings };
  }
  // Edits change only this stored copy, never the live farm.
  for (const edit of body.edits) {
    const plot = config.plots.find((p: Doc) => p.plotId === edit.plotId);
    if (!plot) throw ApiError.badRequest('An edited plot is not part of this version');
    plot[edit.field] = VALUE_SCHEMAS[edit.field].parse(edit.value);
  }
  const doc = await FarmVersion.create({ farmId: ctx.farm._id, createdBy: req.user!.sub, name: body.name, branch: body.branch, notes: body.notes, parentId: body.fromVersionId ?? null, ...config });
  sendSuccess(res, doc, 201);
}));

versionRouter.get('/compare', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const load = async (ref: unknown) => {
    if (ref === 'live') return { name: 'Live farm', plots: (await liveConfig(ctx)).plots };
    const doc: Doc = await FarmVersion.findOne({ _id: id.parse(ref), farmId: ctx.farm._id });
    if (!doc) throw ApiError.notFound('Version not found');
    return { name: doc.name as string, plots: doc.plots };
  };
  const [a, b] = await Promise.all([load(req.query.a), load(req.query.b)]);
  sendSuccess(res, {
    a: { name: a.name, estimate: estimate(a.plots, ctx.farm.bighaToAcre) },
    b: { name: b.name, estimate: estimate(b.plots, ctx.farm.bighaToAcre) },
    changes: diffPlots(a.plots, b.plots),
  });
}));

const picksSchema = z.object({ picks: z.array(z.object({ plotId: id, field: z.string() })).min(1).max(500) });

versionRouter.post('/:id/merge', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(FarmVersion, req.params.id, req.user!, true);
  const changed = await applyToLive(ctx, doc, picksSchema.parse(req.body).picks);
  await writeAuditLog(req, 'VERSION_MERGE', 'FarmVersion', doc.id);
  sendSuccess(res, { plotsChanged: changed });
}));

versionRouter.post('/:id/restore', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(FarmVersion, req.params.id, req.user!, true);
  const picks = doc.plots.flatMap((p: Doc) => PLOT_PARAMS.filter((f) => f !== 'areaUnit' || p.areaUnit).map((field) => ({ plotId: p.plotId, field })));
  const changed = await applyToLive(ctx, doc, picks);
  await writeAuditLog(req, 'VERSION_RESTORE', 'FarmVersion', doc.id);
  const live = await FarmPlot.find({ farmId: ctx.farm._id }).select('_id');
  const missing = doc.plots.filter((p: Doc) => !live.some((l) => l.id === p.plotId)).map((p: Doc) => p.name);
  sendSuccess(res, { plotsChanged: changed, missingPlots: missing });
}));

versionRouter.delete('/:id', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(FarmVersion, req.params.id, req.user!, true);
  await doc.deleteOne();
  sendSuccess(res, { deleted: true });
}));
