import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { hasAllowedSignature } from '../utils/files';
import { pageParams, searchRegex } from '../utils/query';
import {
  createBudgetSchema,
  createExpenseSchema,
  profitabilityCompareSchema,
} from '@farmtwin/validation';
import {
  calculateFinancials,
  calculateSustainability,
  compareCropProfitability,
  estimateYield,
  findCropProfile,
} from '@farmtwin/simulation-engine';
import {
  Budget,
  Expense,
  Farm,
  FarmPlot,
  IrrigationLog,
  SensorReading,
  YieldEstimate,
} from '../models';
import { authenticate, canAccessFarm, receiptUpload, validate } from '../middleware';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';

// Expenses
export const expenseRouter = Router();
expenseRouter.use(authenticate);

expenseRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    const category = req.query.category as string | undefined;
    const filter: Record<string, unknown> = {};

    if (farmId) {
      await canAccessFarm(farmId, req.user!, false);
      filter.farmId = farmId;
    } else {
      filter.ownerId = req.user!.sub;
    }
    if (category) filter.category = category;

    const from = new Date(String(req.query.from ?? ''));
    const to = new Date(String(req.query.to ?? ''));
    if (!Number.isNaN(from.getTime()) || !Number.isNaN(to.getTime())) {
      filter.date = {
        ...(!Number.isNaN(from.getTime()) ? { $gte: from } : {}),
        ...(!Number.isNaN(to.getTime()) ? { $lte: to } : {}),
      };
    }
    const term = searchRegex(req.query.search);
    if (term) filter.description = term;

    const page = pageParams(req);
    const [expenses, all] = await Promise.all([
      Expense.find(filter).sort({ date: -1 }).skip(page.skip).limit(page.limit),
      // Totals cover every matching record, not just the current page.
      Expense.find(filter).select('amount category'),
    ]);
    const totalAmount = all.reduce((s, e) => s + e.amount, 0);

    const byCategory: Record<string, number> = {};
    for (const e of all) {
      byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount;
    }

    sendSuccess(res, {
      items: expenses,
      pagination: page.meta(all.length),
      totalAmount: Number(totalAmount.toFixed(2)),
      byCategory: Object.entries(byCategory).map(([cat, amount]) => ({ category: cat, amount: Math.round(amount) })),
    });
  })
);

expenseRouter.post(
  '/',
  receiptUpload.single('receipt'),
  asyncHandler(async (req, res) => {
    const raw = {
      ...req.body,
      amount: Number(req.body.amount),
      isRecurring: req.body.isRecurring === 'true' || req.body.isRecurring === true,
    };
    const parsed = createExpenseSchema.parse(raw);
    await canAccessFarm(parsed.farmId, req.user!, true);
    if (parsed.plotId && !(await FarmPlot.exists({ _id: parsed.plotId, farmId: parsed.farmId }))) {
      throw ApiError.badRequest('That plot does not belong to this farm');
    }
    if (req.file && !hasAllowedSignature(req.file.path)) {
      fs.unlinkSync(req.file.path);
      throw ApiError.badRequest('The receipt file content is not a PNG, JPEG, WEBP or PDF');
    }

    const expense = await Expense.create({
      ...parsed,
      date: new Date(parsed.date),
      ownerId: req.user!.sub,
      receiptPath: req.file ? `/uploads/${req.file.filename}` : undefined,
    });
    sendSuccess(res, expense, 201);
  })
);

expenseRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const expense = await Expense.findById(req.params.id);
    if (!expense) throw ApiError.notFound('Expense not found');
    await canAccessFarm(expense.farmId.toString(), req.user!, true);
    // farmId is never editable, and only fields the client actually sent are applied.
    const parsed = createExpenseSchema.omit({ farmId: true, plotId: true }).partial().parse(req.body);
    const updates = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in req.body)) as typeof parsed;
    Object.assign(expense, updates);
    if (updates.date) expense.date = new Date(updates.date);
    await expense.save();
    sendSuccess(res, expense);
  })
);

expenseRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const expense = await Expense.findById(req.params.id);
    if (!expense) throw ApiError.notFound('Expense not found');
    await canAccessFarm(expense.farmId.toString(), req.user!, true);
    await Expense.deleteOne({ _id: expense._id });
    sendSuccess(res, { deleted: true });
  })
);

expenseRouter.get(
  '/:id/receipt',
  asyncHandler(async (req, res) => {
    const expense = await Expense.findById(req.params.id);
    if (!expense?.receiptPath) throw ApiError.notFound('No receipt for this expense');
    await canAccessFarm(expense.farmId.toString(), req.user!, false);
    const file = path.join(path.resolve(env.uploadDir), path.basename(expense.receiptPath));
    if (!fs.existsSync(file)) throw ApiError.notFound('Receipt file is no longer available');
    res.download(file);
  })
);

expenseRouter.get(
  '/summary/:farmId',
  asyncHandler(async (req, res) => {
    const farm = await canAccessFarm(req.params.farmId, req.user!, false);
    const [expenses, plots] = await Promise.all([
      Expense.find({ farmId: farm._id }),
      FarmPlot.find({ farmId: farm._id }),
    ]);
    const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
    const totalYieldKg = plots.reduce((s, p) => s + p.estimatedYieldKg, 0);
    const priceOf = (crop: string) => farm.priceOverrides?.get(crop) ?? findCropProfile(crop).defaultPricePerKgInr;
    const avgSellingPrice =
      totalYieldKg > 0
        ? plots.reduce((sum, p) => sum + p.estimatedYieldKg * priceOf(p.cropName), 0) / totalYieldKg
        : 0;
    const summary = calculateFinancials(totalExpenses, totalYieldKg, avgSellingPrice, farm.areaInAcres);
    const prices = Array.from(new Set(plots.map((p) => p.cropName))).map((crop) => ({
      cropName: crop, pricePerKg: priceOf(crop), isOverride: farm.priceOverrides?.has(crop) ?? false,
    }));
    sendSuccess(res, { ...summary, totalYieldKg: Math.round(totalYieldKg), prices }, 200, {
      disclaimer: 'Revenue and ROI use illustrative default selling prices unless manually overridden.',
    });
  })
);

// Budgets
export const budgetRouter = Router();
budgetRouter.use(authenticate);

budgetRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    const filter: Record<string, unknown> = {};
    if (farmId) {
      await canAccessFarm(farmId, req.user!, false);
      filter.farmId = farmId;
    } else {
      filter.ownerId = req.user!.sub;
    }
    const budgets = await Budget.find(filter).sort({ createdAt: -1 });
    const enriched = await Promise.all(
      budgets.map(async (b) => {
        const spentAgg = await Expense.aggregate([
          { $match: { farmId: b.farmId, date: { $gte: b.startDate, $lte: b.endDate } } },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ]);
        const spent = spentAgg[0]?.total ?? 0;
        return {
          ...b.toObject(),
          spentAmount: Math.round(spent),
          utilizationPercent: b.limitAmount > 0 ? Number(((spent / b.limitAmount) * 100).toFixed(1)) : 0,
        };
      })
    );
    sendSuccess(res, enriched);
  })
);

budgetRouter.post(
  '/',
  validate(createBudgetSchema),
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.body.farmId, req.user!, true);
    const budget = await Budget.create({
      ...req.body,
      ownerId: req.user!.sub,
      startDate: new Date(req.body.startDate),
      endDate: new Date(req.body.endDate),
    });
    sendSuccess(res, budget, 201);
  })
);

budgetRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = await Budget.findById(req.params.id);
    if (!b) throw ApiError.notFound('Budget not found');
    await canAccessFarm(b.farmId.toString(), req.user!, true);
    await Budget.deleteOne({ _id: b._id });
    sendSuccess(res, { deleted: true });
  })
);

// Yield Estimates & Profitability & Sustainability
export const yieldRouter = Router();
yieldRouter.use(authenticate);

yieldRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId is required');
    const farm = await canAccessFarm(farmId, req.user!, false);
    const [plots, latest, logs] = await Promise.all([
      FarmPlot.find({ farmId: farm._id }),
      SensorReading.findOne({ farmId: farm._id }).sort({ timestamp: -1 }),
      IrrigationLog.find({ farmId: farm._id }),
    ]);

    const results = plots.map((plot) => {
      const crop = findCropProfile(plot.cropName);
      const res = estimateYield({
        crop,
        areaAcres: plot.areaInAcres,
        soilType: plot.soilType,
        irrigationMethod: plot.irrigationMethod,
        temperatureC: latest?.airTemperature ?? 29,
        soilMoisture: plot.soilMoisture,
        soilPh: plot.soilPh,
        nitrogen: plot.nitrogen,
        phosphorus: plot.phosphorus,
        potassium: plot.potassium,
        growthProgressPercent: plot.growthPercent,
        environmentalStress: plot.stressScore,
      });
      return { plotId: plot._id.toString(), plotName: plot.name, ...res };
    });

    // Only irrigation that was actually logged counts; nothing is invented when there is none.
    const totalWaterLiters = logs.reduce((sum, l) => sum + l.volumeLiters, 0);
    const totalYieldKg = results.reduce((sum, r) => sum + r.expectedYieldKg, 0);
    // Planned fertiliser use from crop nutrient targets (kg/ha converted to kg/acre).
    const fertilizerKgTotal = plots.reduce((sum, p) => {
      const n = findCropProfile(p.cropName).nutrientTarget;
      return sum + (n.n + n.p + n.k) * 0.4047 * p.areaInAcres;
    }, 0);
    const cultivated = plots.reduce((sum, p) => sum + p.areaInAcres, 0);
    const requirementMm = cultivated
      ? plots.reduce((sum, p) => sum + findCropProfile(p.cropName).waterRequirementMm * p.areaInAcres, 0) / cultivated
      : 0;
    const sustainability = calculateSustainability({
      totalWaterLiters,
      areaAcres: cultivated || farm.areaInAcres,
      estimatedYieldKg: totalYieldKg || 1,
      irrigationMethod: farm.irrigationMethod,
      cropWaterRequirementMm: requirementMm,
      fertilizerKgTotal,
      energyKwh: (totalWaterLiters / 1000) * 0.45,
    });
    Object.assign(sustainability.methodology, {
      totalWaterLiters: 'Sum of logged irrigation events. Rainfall is not included.',
      fertilizerKgPerAcre: 'Planned N+P+K from each crop profile target, not measured application.',
      estimatedEnergyKwh: 'Pumped water (kL) x 0.45 kWh, an illustrative pumping intensity.',
    });
    const months = new Map<string, number>();
    logs.forEach((l) => {
      const key = l.executedAt.toISOString().slice(0, 7);
      months.set(key, (months.get(key) ?? 0) + l.volumeLiters);
    });
    const waterHistory = [...months].sort().map(([month, liters]) => ({ month, liters: Math.round(liters) }));

    sendSuccess(res, { estimates: results, sustainability, waterHistory, hasIrrigationData: logs.length > 0 }, 200, {
      disclaimer: 'Heuristic mathematical model output — not scientifically validated AI predictions.',
    });
  })
);

yieldRouter.post(
  '/save',
  asyncHandler(async (req, res) => {
    const farmId = String(req.body?.farmId ?? '');
    if (!farmId) throw ApiError.badRequest('farmId is required');
    const farm = await canAccessFarm(farmId, req.user!, false);
    const crop = findCropProfile(req.body.cropName);
    const result = estimateYield({
      crop,
      areaAcres: Number(req.body.areaAcres ?? farm.areaInAcres),
      soilType: req.body.soilType ?? farm.soilType,
      irrigationMethod: req.body.irrigationMethod ?? farm.irrigationMethod,
      temperatureC: Number(req.body.temperatureC ?? 28),
      soilMoisture: Number(req.body.soilMoisture ?? 54),
      soilPh: Number(req.body.soilPh ?? 6.8),
      nitrogen: Number(req.body.nitrogen ?? crop.nutrientTarget.n),
      phosphorus: Number(req.body.phosphorus ?? crop.nutrientTarget.p),
      potassium: Number(req.body.potassium ?? crop.nutrientTarget.k),
    });
    const doc = await YieldEstimate.create({
      farmId: farm._id,
      plotId: req.body.plotId || null,
      cropName: crop.name,
      result,
    });
    sendSuccess(res, doc, 201);
  })
);

yieldRouter.post(
  '/compare-crops',
  validate(profitabilityCompareSchema),
  asyncHandler(async (req, res) => {
    const rows = compareCropProfitability(req.body);
    sendSuccess(res, rows, 200, {
      disclaimer: 'Uses illustrative default crop prices unless overridden. Not live market quotes.',
    });
  })
);
