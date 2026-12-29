/** Risk intelligence, benchmarking, model evaluation and the farm digital passport. */
import crypto from 'node:crypto';
import { Router } from 'express';
import { Schema } from 'mongoose';
import { z } from 'zod';
import {
  accuracyMetrics, assessRisks, calculateSustainability, canonicalJson, findCropProfile, RISK_ASSUMPTIONS, type RiskInput,
} from '@farmtwin/simulation-engine';
import { env } from '../config/env';
import { authenticate, authorize } from '../middleware';
import { CropCycle, Expense, Farm, FarmPlot, IrrigationLog } from '../models';
import { gatherFacts } from '../services/facts.service';
import { streamPdfReport } from '../utils/export';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { farmScope } from '../utils/query';
import { farmContext, farmModel, farmResource, id, ownedDoc, type Doc } from './core';
import { HarvestRecord, InventoryItem, InventoryTransaction } from './operations';
import { EmissionRecord, SoilSample } from './simulations';

const Mixed = Schema.Types.Mixed;
const DAY = 86_400_000;
const round = (v: number, d = 1) => Number(v.toFixed(d));

/** Recorded market prices, supplied by the market module when it has data. */
export const priceSources: Array<(farmId: string) => Promise<RiskInput['prices']>> = [];
export const pricesFor = async (farmId: string) => (await Promise.all(priceSources.map((s) => s(farmId)))).flat();

/* ───────────── Risk ───────────── */
export const RiskAssessment = farmModel('RiskAssessment', { day: String, risks: [Mixed] }, [[{ farmId: 1, day: 1 }, { unique: true }]]);

export const riskRouter = Router();
riskRouter.use(authenticate);
riskRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const facts = await gatherFacts(ctx.farm, await pricesFor(ctx.farm.id));
  const risks = assessRisks(facts.risk);
  if (ctx.canEdit) {
    // One record per day gives a trend without unbounded growth.
    await RiskAssessment.updateOne({ farmId: ctx.farm._id, day: new Date().toISOString().slice(0, 10) }, { $set: { risks } }, { upsert: true });
  }
  const history: Doc[] = await RiskAssessment.find({ farmId: ctx.farm._id }).sort({ day: -1 }).limit(60);
  sendSuccess(res, {
    risks, assumptions: RISK_ASSUMPTIONS, evidence: facts.risk,
    history: history.reverse().map((h) => ({ day: h.day, ...Object.fromEntries(h.risks.map((r: Doc) => [r.category, r.score])) })),
  });
}));

/* ───────────── Benchmarking ───────────── */
async function farmMetrics(farm: InstanceType<typeof Farm>, crop?: string) {
  const plots = await FarmPlot.find({ farmId: farm._id, ...(crop ? { cropName: crop } : {}) });
  if (!plots.length) return null;
  const plotIds = plots.map((p) => p._id);
  const area = plots.reduce((s, p) => s + p.areaInAcres, 0);
  const since = new Date(Date.now() - 90 * DAY);
  const [water, expenses] = await Promise.all([
    IrrigationLog.aggregate([{ $match: { farmId: farm._id, plotId: { $in: plotIds }, executedAt: { $gte: since } } }, { $group: { _id: null, total: { $sum: '$volumeLiters' } } }]),
    Expense.aggregate([{ $match: { farmId: farm._id, date: { $gte: since }, ...(crop ? { cropName: crop } : {}) } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
  ]);
  const yieldKg = plots.reduce((s, p) => s + p.estimatedYieldKg, 0);
  const revenue = plots.reduce((s, p) => s + p.estimatedYieldKg * findCropProfile(p.cropName).defaultPricePerKgInr, 0);
  const liters = water[0]?.total ?? 0;
  const spent = expenses[0]?.total ?? 0;
  const weighted = (fn: (p: (typeof plots)[number]) => number) => plots.reduce((s, p) => s + fn(p) * p.areaInAcres, 0) / area;
  const sustainability = calculateSustainability({
    totalWaterLiters: liters, areaAcres: area, estimatedYieldKg: yieldKg, irrigationMethod: farm.irrigationMethod,
    cropWaterRequirementMm: weighted((p) => findCropProfile(p.cropName).waterRequirementMm), fertilizerKgTotal: 0, energyKwh: 0,
  });
  return {
    areaAcres: round(area, 2), yieldPerAcre: round(yieldKg / area, 0), waterPerAcre: round(liters / area, 0), expensePerAcre: round(spent / area, 0),
    profitPerAcre: round((revenue - spent) / area, 0), cropHealth: round(100 - weighted((p) => p.stressScore)),
    irrigationEfficiency: sustainability.irrigationEfficiencyPercent,
    // Water savings are meaningless without any recorded irrigation.
    sustainability: liters > 0 ? sustainability.sustainabilityScore : null,
  };
}

export const benchmarkRouter = Router();
benchmarkRouter.use(authenticate);
benchmarkRouter.get('/', asyncHandler(async (req, res) => {
  const crop = typeof req.query.crop === 'string' && req.query.crop ? req.query.crop : undefined;
  const mine = await Farm.find(farmScope(req.user!)).sort({ createdAt: 1 }).limit(20);
  const farms = [];
  for (const farm of mine) {
    const metrics = await farmMetrics(farm, crop);
    if (metrics) farms.push({ farmId: farm.id, name: farm.name, optIn: farm.benchmarkOptIn, isOwner: farm.ownerId.toString() === req.user!.sub, ...metrics });
  }
  // Community figures are averages only, and need enough farms that none can be picked out.
  const peers = await Farm.find({ benchmarkOptIn: true }).limit(200);
  const values = (await Promise.all(peers.map((f) => farmMetrics(f, crop)))).filter(Boolean) as Array<Record<string, number | null>>;
  let community = null;
  if (values.length >= 5) {
    community = Object.fromEntries(Object.keys(values[0]).filter((k) => k !== 'areaAcres').map((k) => {
      const nums = values.map((v) => v[k]).filter((v): v is number => v !== null);
      return [k, nums.length >= 5 ? round(nums.reduce((s, v) => s + v, 0) / nums.length) : null];
    }));
  }
  sendSuccess(res, {
    farms, community, communityCount: values.length, minimumCommunity: 5,
    notes: ['Per-acre values use current plots.', 'Water and expenses cover the last 90 days.', 'Yield and revenue are model estimates, not harvest results.'],
  });
}));
benchmarkRouter.patch('/opt-in', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  if (ctx.farm.ownerId.toString() !== req.user!.sub) throw ApiError.forbidden('Only the farm owner can share anonymised figures');
  ctx.farm.benchmarkOptIn = z.boolean().parse(req.body.optIn);
  await ctx.farm.save();
  sendSuccess(res, { optIn: ctx.farm.benchmarkOptIn });
}));

/* ───────────── Model evaluation ───────────── */
const rowSchema = z.object({ cropName: z.string().trim().min(2).max(40), areaAcres: z.number().min(0).max(1e6), estimatedYieldKg: z.number().min(0).max(1e9).optional(), actualYieldKg: z.number().min(0).max(1e9) });
export const EvaluationDataset = farmModel('EvaluationDataset', { name: String, kind: String, rows: [Mixed] });
export const ModelEvaluation = farmModel('ModelEvaluation', { name: String, datasetName: String, datasetKind: String, results: [Mixed], quality: Mixed });

const datasetRouter = farmResource({
  model: EvaluationDataset,
  schema: z.object({ name: z.string().trim().min(2).max(80), kind: z.enum(['training', 'validation', 'observed', 'simulated']), rows: z.array(rowSchema).min(1).max(2000) }),
});

type Row = z.infer<typeof rowSchema>;
const MODELS: Record<string, { label: string; predict: (r: Row) => number | null }> = {
  'twin-heuristic-1': { label: 'Digital-twin estimate recorded at harvest', predict: (r) => r.estimatedYieldKg || null },
  'crop-average-1': { label: 'Catalogue average yield × area', predict: (r) => (r.areaAcres > 0 ? findCropProfile(r.cropName).baselineYieldKgPerAcre * r.areaAcres : null) },
};

function dataQuality(rows: Row[]) {
  const seen = new Set<string>();
  let duplicates = 0, outliers = 0;
  for (const r of rows) {
    const key = `${r.cropName}|${r.areaAcres}|${r.actualYieldKg}`;
    if (seen.has(key)) duplicates++;
    seen.add(key);
    const typical = findCropProfile(r.cropName).baselineYieldKgPerAcre * r.areaAcres;
    if (typical > 0 && (r.actualYieldKg > typical * 3 || r.actualYieldKg < typical * 0.2)) outliers++;
  }
  return { rows: rows.length, missingEstimate: rows.filter((r) => !r.estimatedYieldKg).length, missingArea: rows.filter((r) => !r.areaAcres).length, duplicates, outliers };
}

function evaluate(rows: Row[]) {
  return Object.entries(MODELS).map(([version, model]) => {
    const points = rows.flatMap((r) => {
      const estimated = model.predict(r);
      return estimated === null ? [] : [{ cropName: r.cropName, estimated: Math.round(estimated), actual: r.actualYieldKg, residual: Math.round(estimated - r.actualYieldKg) }];
    });
    return { version, label: model.label, metrics: accuracyMetrics(points), points: points.slice(0, 200) };
  });
}

async function harvestRows(filter: object): Promise<Row[]> {
  const records: Doc[] = await HarvestRecord.find(filter).limit(2000);
  const plots = await FarmPlot.find({ _id: { $in: records.map((r) => r.plotId).filter(Boolean) } });
  return records.map((r) => ({
    cropName: r.cropName, actualYieldKg: r.actualYieldKg, estimatedYieldKg: r.estimatedYieldKg || undefined,
    areaAcres: plots.find((p) => p.id === String(r.plotId))?.areaInAcres ?? 0,
  }));
}

export const evaluationRouter = farmResource({
  model: ModelEvaluation,
  schema: z.object({ name: z.string().trim().min(2).max(80), datasetId: z.union([id, z.literal('harvests')]).default('harvests') }),
  prepare: async (data, ctx, existing) => {
    if (existing) throw ApiError.conflict('Evaluations are kept as they were run');
    let rows: Row[];
    if (data.datasetId === 'harvests') {
      rows = await harvestRows({ farmId: ctx.farm._id });
      Object.assign(data, { datasetName: 'Recorded harvests of this farm', datasetKind: 'observed' });
    } else {
      const set: Doc = await EvaluationDataset.findOne({ _id: data.datasetId, farmId: ctx.farm._id });
      if (!set) throw ApiError.badRequest('datasetId does not belong to this farm');
      rows = set.rows;
      Object.assign(data, { datasetName: set.name, datasetKind: set.kind });
    }
    if (!rows.length) throw ApiError.badRequest('There are no observations to evaluate yet. Record a harvest or add a dataset.');
    data.results = evaluate(rows);
    data.quality = dataQuality(rows);
  },
  extend: (router) => {
    // Platform-wide accuracy across every farm's harvests, without farm or owner details.
    router.get('/platform', authorize('admin'), asyncHandler(async (_req, res) => {
      const rows = await harvestRows({});
      sendSuccess(res, { quality: dataQuality(rows), results: rows.length ? evaluate(rows).map(({ points: _p, ...r }) => r) : [] });
    }));
  },
});

/* ───────────── Passport ───────────── */
export const FarmPassport = farmModel('FarmPassport', {
  title: String, token: { type: String, required: true }, expiresAt: Date, revoked: { type: Boolean, default: false }, data: Mixed, digest: String,
}, [[{ token: 1 }, { unique: true }]], { minimize: false });

const sign = (data: unknown) => crypto.createHmac('sha256', process.env.PASSPORT_SECRET || `${env.jwtRefreshSecret}:passport`).update(canonicalJson(data)).digest('hex');

async function passportData(farm: InstanceType<typeof Farm>) {
  const farmId = farm._id;
  const [plots, cycles, soil, water, inputs, items, harvests, emissions] = await Promise.all([
    FarmPlot.find({ farmId }),
    CropCycle.find({ farmId }).sort({ startedAt: -1 }).limit(50),
    SoilSample.find({ farmId }).sort({ sampledAt: -1 }).limit(20) as Promise<Doc[]>,
    IrrigationLog.aggregate([{ $match: { farmId } }, { $group: { _id: null, events: { $sum: 1 }, liters: { $sum: '$volumeLiters' } } }]),
    InventoryTransaction.aggregate([{ $match: { farmId, type: 'out' } }, { $group: { _id: '$itemId', quantity: { $sum: '$quantity' } } }]),
    InventoryItem.find({ farmId }) as Promise<Doc[]>,
    HarvestRecord.find({ farmId }).sort({ harvestDate: -1 }).limit(50) as Promise<Doc[]>,
    EmissionRecord.find({ farmId }) as Promise<Doc[]>,
  ]);
  // Deliberately excludes owner identity, coordinates, workers and money.
  return JSON.parse(JSON.stringify({
    farm: { id: farm.id, name: farm.name, district: farm.district ?? null, state: farm.state, areaAcres: farm.areaInAcres, soilType: farm.soilType, irrigationMethod: farm.irrigationMethod },
    plots: plots.map((p) => ({ name: p.name, cropName: p.cropName, areaAcres: p.areaInAcres })),
    cropHistory: cycles.map((c) => ({ cropName: c.cropName, season: c.season, sown: c.startedAt, status: c.status })),
    soilTests: soil.map((s) => ({ date: s.sampledAt, source: s.source, ph: s.ph ?? null, nitrogen: s.nitrogen ?? null, phosphorus: s.phosphorus ?? null, potassium: s.potassium ?? null })),
    irrigation: { events: water[0]?.events ?? 0, liters: Math.round(water[0]?.liters ?? 0) },
    inputsUsed: inputs.map((i) => { const item = items.find((x) => x.id === String(i._id)); return { name: item?.name ?? 'Removed item', unit: item?.unit ?? '', quantity: i.quantity }; }),
    harvests: harvests.map((h) => ({ cropName: h.cropName, date: h.harvestDate, yieldKg: h.actualYieldKg, storage: h.storageLocation ?? null, transport: h.transport ?? null })),
    sustainability: { estimatedKgCo2e: Math.round(emissions.reduce((s, e) => s + e.kgCo2e, 0)), records: emissions.length },
    statement: 'Self-reported and simulated farm records. This is not an official agricultural certification.',
  }));
}

const present = (p: Doc) => ({ ...p.toObject(), verified: sign(p.data) === p.digest, expired: Boolean(p.expiresAt && p.expiresAt < new Date()) });

export const passportRouter = Router();
passportRouter.use(authenticate);
passportRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const docs: Doc[] = await FarmPassport.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(50);
  // The public token grants access, so only editors see it.
  sendSuccess(res, docs.map((d) => ({ ...present(d), ...(ctx.canEdit ? {} : { token: undefined }) })));
}));
passportRouter.post('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const body = z.object({ title: z.string().trim().min(2).max(80), expiresInDays: z.coerce.number().int().min(1).max(365).default(90) }).parse(req.body);
  const data = await passportData(ctx.farm);
  const doc = await FarmPassport.create({
    farmId: ctx.farm._id, createdBy: req.user!.sub, title: body.title, token: crypto.randomBytes(24).toString('base64url'),
    expiresAt: new Date(Date.now() + body.expiresInDays * DAY), data, digest: sign(data),
  });
  sendSuccess(res, present(doc), 201);
}));
passportRouter.post('/:id/revoke', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(FarmPassport, req.params.id, req.user!, true);
  doc.revoked = true;
  await doc.save();
  sendSuccess(res, present(doc));
}));
passportRouter.get('/:id/pdf', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(FarmPassport, req.params.id, req.user!);
  const d = doc.data;
  const day = (v: string) => String(v).slice(0, 10);
  const lines = (list: Doc[], fn: (x: Doc) => string) => (list.length ? list.map(fn) : ['No records.']);
  streamPdfReport(res, {
    filename: `passport-${doc.id}.pdf`, title: doc.title, subtitle: `${d.farm.name} — ${d.farm.state}`,
    disclaimer: `${d.statement} Integrity digest ${doc.digest}.`,
    sections: [
      { heading: 'Farm', lines: [`Area ${d.farm.areaAcres} acres, ${d.farm.soilType} soil, ${d.farm.irrigationMethod} irrigation`] },
      { heading: 'Crop history', lines: lines(d.cropHistory, (c) => `${day(c.sown)} ${c.cropName} (${c.season}, ${c.status})`) },
      { heading: 'Soil tests', lines: lines(d.soilTests, (s) => `${day(s.date)} ${s.source}: pH ${s.ph ?? '-'}, N ${s.nitrogen ?? '-'}, P ${s.phosphorus ?? '-'}, K ${s.potassium ?? '-'}`) },
      { heading: 'Irrigation and inputs', lines: [`${d.irrigation.events} irrigation events, ${d.irrigation.liters} litres`, ...lines(d.inputsUsed, (i) => `${i.name}: ${i.quantity} ${i.unit}`)] },
      { heading: 'Harvest, storage and transport', lines: lines(d.harvests, (h) => `${day(h.date)} ${h.cropName} ${h.yieldKg} kg; storage ${h.storage ?? '-'}; transport ${h.transport ?? '-'}`) },
      { heading: 'Sustainability estimate', lines: [`${d.sustainability.estimatedKgCo2e} kg CO2e from ${d.sustainability.records} records (estimate)`] },
    ],
  });
}));

export const publicPassportRouter = Router();
publicPassportRouter.get('/:token', asyncHandler(async (req, res) => {
  const doc: Doc = await FarmPassport.findOne({ token: String(req.params.token).slice(0, 64) });
  if (!doc || doc.revoked || (doc.expiresAt && doc.expiresAt < new Date())) throw ApiError.notFound('This passport link is not available');
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, { title: doc.title, createdAt: doc.createdAt, data: doc.data, digest: doc.digest, verified: sign(doc.data) === doc.digest });
}));

export const analyticsRoutes: Array<[string, Router]> = [
  ['/risks', riskRouter], ['/benchmarks', benchmarkRouter], ['/evaluation-datasets', datasetRouter], ['/evaluations', evaluationRouter],
  ['/passports', passportRouter], ['/public/passports', publicPassportRouter],
];
