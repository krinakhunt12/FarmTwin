/** Saved simulations. Each record stores its inputs and the model output computed from them. */
import fs from 'node:fs';
import path from 'node:path';
import { Schema } from 'mongoose';
import { z } from 'zod';
import {
  analyseSoil, DEFAULT_EMISSION_FACTORS, DISASTER_TYPES, evaluateRotation, findCropProfile, getCropRegistry, GREENHOUSE_CROPS, HYDRO_CROPS,
  insuranceOutcome, OBJECTIVES, optimiseFarm, PEST_STRATEGIES, PEST_TYPES, planDroneMission, recommendNextCrop, ROTATION_ASSUMPTIONS, runTournament,
  simulateDisaster, simulateGreenhouseDay, simulateIntercrop, simulatePestSpread, simulateSolar, SOLAR_ASSUMPTIONS, stepHydroponics,
  type DisasterConfig, type EmissionSource, type PestStrategy, type PestType,
} from '@farmtwin/simulation-engine';
import { env } from '../config/env';
import { receiptUpload } from '../middleware';
import { FarmPlot } from '../models';
import { hasAllowedSignature } from '../utils/files';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import {
  date, farmContext, farmModel, farmResource, id, money, oid, optionalId, ownedDoc,
  type Ctx, type Doc, type FarmModel,
} from './core';
import { HarvestRecord } from './operations';

const str = (max = 120) => z.string().trim().max(max);
const name = str().min(1);
const num = (min: number, max: number) => z.coerce.number().min(min).max(max);
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const Mixed = Schema.Types.Mixed;

async function plotsOf(ctx: Ctx, ids?: string[]) {
  const plots = await FarmPlot.find({ farmId: ctx.farm._id, ...(ids?.length ? { _id: { $in: ids } } : {}) });
  if (!plots.length) throw ApiError.badRequest('Add at least one plot to this farm first');
  return plots;
}
const price = (crop: string) => findCropProfile(crop).defaultPricePerKgInr;

/** A resource whose `result` is recomputed from its inputs on every create and update. */
function computed(model: FarmModel, schema: z.AnyZodObject, compute: (input: Record<string, any>, ctx: Ctx) => unknown | Promise<unknown>, extra: Partial<Parameters<typeof farmResource>[0]> = {}) {
  return farmResource({
    model, schema,
    prepare: async (data, ctx, existing) => {
      const input = { ...(existing ? existing.toObject({ flattenObjectIds: true }) : {}), ...data };
      try {
        data.result = await compute(input, ctx);
      } catch (err) {
        if (err instanceof RangeError) throw ApiError.badRequest(err.message);
        throw err;
      }
    },
    ...extra,
  });
}

/* ───────────── Disasters ───────────── */
export const DisasterScenario = farmModel('DisasterScenario', {
  name: String, type: String, intensity: Number, durationDays: Number, startDate: Date, plotIds: [Schema.Types.ObjectId],
  recoveryIrrigation: Boolean, recoveryDrainage: Boolean, result: Mixed,
});
const disasterRouter = computed(
  DisasterScenario,
  z.object({
    name, type: z.enum(DISASTER_TYPES), intensity: num(1, 100), durationDays: int(1, 120), startDate: date.default(() => new Date()),
    plotIds: z.array(id).max(100).default([]), recoveryIrrigation: z.boolean().default(true), recoveryDrainage: z.boolean().default(true),
  }),
  async (input, ctx) => {
    const plots = await plotsOf(ctx, input.plotIds);
    return simulateDisaster(
      plots.map((p) => ({ id: p.id, name: p.name, cropName: p.cropName, areaAcres: p.areaInAcres, soilMoisture: p.soilMoisture, growthPercent: p.growthPercent, expectedYieldKg: p.estimatedYieldKg })),
      input as DisasterConfig, price
    );
  },
  { refs: { plotIds: FarmPlot as unknown as FarmModel } }
);

/* ───────────── Rotation and intercropping ───────────── */
export const CropRotationPlan = farmModel('CropRotationPlan', { name: String, areaAcres: Number, startNitrogen: Number, slots: [Mixed], result: Mixed });
const season = z.enum(['kharif', 'rabi', 'zaid']);
const rotationRouter = computed(
  CropRotationPlan,
  z.object({
    name, areaAcres: num(0.05, 10_000), startNitrogen: num(0, 320).default(200),
    slots: z.array(z.object({ year: int(1, 6), season, cropName: str(40) })).min(1).max(18),
  }),
  (input) => {
    if (new Set(input.slots.map((s: { year: number; season: string }) => `${s.year}-${s.season}`)).size !== input.slots.length) throw new RangeError('Each season can hold only one crop');
    const monoculture = evaluateRotation(input.slots.map((s: any) => ({ ...s, cropName: input.slots[0].cropName })), input.areaAcres, input.startNitrogen);
    return { ...evaluateRotation(input.slots, input.areaAcres, input.startNitrogen), monoculture, assumptions: ROTATION_ASSUMPTIONS };
  },
  {
    extend: (router) => {
      router.get('/recommend', asyncHandler(async (req, res) => {
        await farmContext(req.query.farmId, req.user!);
        sendSuccess(res, recommendNextCrop(season.parse(req.query.season), typeof req.query.previous === 'string' ? req.query.previous : null));
      }));
    },
  }
);

export const IntercroppingPlan = farmModel('IntercroppingPlan', { name: String, plotId: oid('FarmPlot'), areaAcres: Number, parts: [Mixed], result: Mixed });
const intercropRouter = computed(
  IntercroppingPlan,
  z.object({
    name, plotId: optionalId, areaAcres: num(0.05, 10_000),
    parts: z.array(z.object({ cropName: str(40), percent: num(1, 100), rowSpacingCm: num(10, 500), plantSpacingCm: num(2, 500) })).min(2).max(4),
  }),
  async (input, ctx) => {
    if (input.plotId) {
      const plot = await FarmPlot.findOne({ _id: input.plotId, farmId: ctx.farm._id });
      if (plot && input.areaAcres > plot.areaInAcres + 0.001) throw new RangeError(`The plot is only ${plot.areaInAcres} acres`);
    }
    return simulateIntercrop(input.areaAcres, input.parts);
  }
);

/* ───────────── Pests ───────────── */
export const PestSimulation = farmModel('PestSimulation', {
  name: String, pest: String, strategy: String, temperatureC: Number, humidity: Number, density: Number, days: Number, originPlotId: oid('FarmPlot'), result: Mixed,
});
const pestSchema = z.object({
  name, pest: z.enum(Object.keys(PEST_TYPES) as [PestType]), strategy: z.enum(Object.keys(PEST_STRATEGIES) as [PestStrategy]),
  temperatureC: num(0, 50), humidity: num(0, 100), density: num(0, 100).default(60), days: int(1, 60).default(30), originPlotId: id,
});
async function pestRun(input: Record<string, any>, ctx: Ctx) {
  const plots = await plotsOf(ctx);
  const origin = plots.find((p) => p.id === String(input.originPlotId));
  if (!origin) throw ApiError.badRequest('originPlotId does not belong to this farm');
  const cols = Math.max(...plots.map((p) => p.gridX + p.gridW), 1);
  const rows = Math.max(...plots.map((p) => p.gridY + p.gridH), 1);
  return simulatePestSpread({
    plots: plots.map((p) => ({ id: p.id, cropName: p.cropName, areaAcres: p.areaInAcres, gridX: p.gridX, gridY: p.gridY, gridW: p.gridW, gridH: p.gridH, expectedYieldKg: p.estimatedYieldKg, pricePerKg: price(p.cropName) })),
    cols, rows, pest: input.pest, strategy: input.strategy, temperatureC: input.temperatureC, humidity: input.humidity, density: input.density, days: input.days,
    origins: [{ x: origin.gridX + origin.gridW / 2, y: origin.gridY + origin.gridH / 2 }], seed: `${ctx.farm._id}-${input.pest}`,
  });
}
const pestRouter = computed(PestSimulation, pestSchema, async (input, ctx) => {
  const chosen = await pestRun(input, ctx);
  const comparison = [];
  for (const strategy of Object.keys(PEST_STRATEGIES) as PestStrategy[]) {
    const { lossInr, controlCost, netImpactInr, yieldLossKg } = await pestRun({ ...input, strategy }, ctx);
    comparison.push({ strategy, label: PEST_STRATEGIES[strategy].label, lossInr, controlCost, netImpactInr, yieldLossKg });
  }
  return { ...chosen, comparison };
});

/* ───────────── Solar, energy readings ───────────── */
export const EnergySystem = farmModel('EnergySystem', {
  name: String, panelKw: Number, peakSunHours: Number, cloudCoverPercent: Number, pumpKw: Number, pumpStartHour: Number, pumpHours: Number,
  batteryKwh: Number, gridTariffInr: Number, installCostPerKwInr: Number, batteryCostPerKwhInr: Number, subsidyPercent: Number, result: Mixed,
});
const energyRouter = computed(
  EnergySystem,
  z.object({
    name, panelKw: num(0, 1000), peakSunHours: num(1, 9).default(5.5), cloudCoverPercent: num(0, 100).default(10), pumpKw: num(0, 500),
    pumpStartHour: int(0, 23).default(9), pumpHours: num(0, 24), batteryKwh: num(0, 5000).default(0), gridTariffInr: num(0, 100).default(8),
    installCostPerKwInr: money.default(50000), batteryCostPerKwhInr: money.default(20000), subsidyPercent: num(0, 100).default(0),
  }),
  (input) => ({ ...simulateSolar(input as never), assumptions: SOLAR_ASSUMPTIONS })
);
export const EnergyReading = farmModel('EnergyReading', { systemId: oid('EnergySystem'), date: Date, generatedKwh: Number, consumedKwh: Number, gridKwh: Number }, [[{ farmId: 1, date: -1 }]]);
const readingRouter = farmResource({
  model: EnergyReading, refs: { systemId: EnergySystem }, sort: { date: -1 },
  schema: z.object({ systemId: optionalId, date, generatedKwh: num(0, 1e6).default(0), consumedKwh: num(0, 1e6), gridKwh: num(0, 1e6).default(0) }),
});

/* ───────────── Carbon ───────────── */
export const EmissionRecord = farmModel('EmissionRecord', { date: Date, source: String, category: String, quantity: Number, factor: Number, kgCo2e: Number, notes: String }, [[{ farmId: 1, date: -1 }]]);
export const CarbonGoal = farmModel('CarbonGoal', { year: Number, targetKgCo2e: Number }, [[{ farmId: 1, year: 1 }, { unique: true }]]);
const SOURCES = Object.keys(DEFAULT_EMISSION_FACTORS) as [EmissionSource];
const emissionRouter = farmResource({
  model: EmissionRecord, sort: { date: -1 }, filters: ['source', 'category'],
  schema: z.object({
    date: date.default(() => new Date()), source: z.enum(SOURCES), category: z.enum(['electricity', 'diesel', 'machinery', 'transport', 'fertilizer']).optional(),
    quantity: num(0, 1e7), factor: num(0, 1000).optional(), notes: str(300).optional(),
  }),
  prepare: (data, _ctx, existing) => {
    const source = (data.source ?? existing?.source) as EmissionSource;
    const factor = data.factor ?? (data.source ? DEFAULT_EMISSION_FACTORS[source] : existing?.factor) ?? DEFAULT_EMISSION_FACTORS[source];
    data.factor = factor;
    data.category = data.category ?? existing?.category ?? { electricity_kwh: 'electricity', diesel_liter: 'diesel', fertilizer_kg: 'fertilizer', transport_tonne_km: 'transport' }[source];
    data.kgCo2e = Math.round((data.quantity ?? existing?.quantity ?? 0) * factor * 100) / 100;
  },
  extend: (router) => {
    router.get('/summary', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const [records, harvests, energy, goals] = await Promise.all([
        EmissionRecord.find({ farmId: ctx.farm._id }) as Promise<Doc[]>,
        HarvestRecord.find({ farmId: ctx.farm._id }) as Promise<Doc[]>,
        EnergyReading.find({ farmId: ctx.farm._id }) as Promise<Doc[]>,
        CarbonGoal.find({ farmId: ctx.farm._id }).sort({ year: -1 }) as Promise<Doc[]>,
      ]);
      const total = records.reduce((s, r) => s + r.kgCo2e, 0);
      const group = (key: (r: Doc) => string) => Object.entries(records.reduce((m: Record<string, number>, r) => ((m[key(r)] = (m[key(r)] ?? 0) + r.kgCo2e), m), {})).map(([label, kgCo2e]) => ({ label, kgCo2e: Math.round(kgCo2e) }));
      const produce = harvests.reduce((s, h) => s + h.actualYieldKg, 0);
      const consumed = energy.reduce((s, e) => s + e.consumedKwh, 0);
      const grid = energy.reduce((s, e) => s + e.gridKwh, 0);
      const plots = await FarmPlot.find({ farmId: ctx.farm._id });
      const efficiency = { drip: 90, sprinkler: 75, manual: 60, flood: 50 };
      const area = plots.reduce((s, p) => s + p.areaInAcres, 0);
      sendSuccess(res, {
        totalKgCo2e: Math.round(total),
        byCategory: group((r) => r.category),
        bySeason: group((r) => { const m = new Date(r.date).getMonth(); return `${new Date(r.date).getFullYear()} ${m >= 5 && m <= 9 ? 'kharif' : m >= 2 && m <= 4 ? 'zaid' : 'rabi'}`; }),
        kgCo2ePerKgProduce: produce ? Math.round((total / produce) * 1000) / 1000 : null,
        renewableSharePercent: consumed ? Math.round((1 - grid / consumed) * 100) : null,
        waterConservationScore: area ? Math.round(plots.reduce((s, p) => s + efficiency[p.irrigationMethod] * p.areaInAcres, 0) / area) : null,
        goals: goals.map((g) => {
          const used = Math.round(records.filter((r) => new Date(r.date).getFullYear() === g.year).reduce((s, r) => s + r.kgCo2e, 0));
          return { _id: g._id, year: g.year, targetKgCo2e: g.targetKgCo2e, usedKgCo2e: used, onTrack: used <= g.targetKgCo2e };
        }),
        factors: DEFAULT_EMISSION_FACTORS,
        disclaimer: 'Planning estimate from the factors shown. Not a certified carbon account and not suitable for carbon credits.',
      });
    }));
  },
});
const goalRouter = farmResource({ model: CarbonGoal, sort: { year: -1 }, schema: z.object({ year: int(2000, 2100), targetKgCo2e: num(0, 1e9) }) });

/* ───────────── Insurance ───────────── */
export const InsuranceScenario = farmModel('InsuranceScenario', {
  name: String, cropValueInr: Number, premiumInr: Number, coveragePercent: Number, deductiblePercent: Number, disasterId: oid('DisasterScenario'), result: Mixed,
});
const insuranceRouter = computed(
  InsuranceScenario,
  z.object({ name, cropValueInr: money, premiumInr: money, coveragePercent: num(0, 100), deductiblePercent: num(0, 100), disasterId: optionalId }),
  async (input, ctx) => {
    const policy = input as never;
    let disaster = null;
    if (input.disasterId) {
      const d: Doc = await DisasterScenario.findOne({ _id: input.disasterId, farmId: ctx.farm._id });
      if (!d) throw ApiError.badRequest('disasterId does not belong to this farm');
      const base = d.result.baseline.yieldKg || 1;
      disaster = { name: d.name, ...insuranceOutcome(policy, Math.round((1 - d.result.disaster.yieldKg / base) * 100)) };
    }
    return {
      scenarios: [0, 10, 25, 50, 75, 100].map((loss) => insuranceOutcome(policy, loss)),
      disaster,
      disclaimer: 'Hypothetical calculator. Not an insurance offer, quote, or claim assessment; no payout is guaranteed.',
    };
  },
  { refs: { disasterId: DisasterScenario } }
);

/* ───────────── Optimisation ───────────── */
export const OptimizationRun = farmModel('OptimizationRun', {
  name: String, objective: String, season: String, irrigationMethod: String, landAcres: Number, waterLiters: Number, budgetInr: Number, labourPersonDays: Number, crops: [String], result: Mixed,
});
const optimiseRouter = computed(
  OptimizationRun,
  z.object({
    name, objective: z.enum(OBJECTIVES), season: z.enum(['kharif', 'rabi', 'zaid', 'annual']), irrigationMethod: z.enum(['drip', 'sprinkler', 'flood', 'manual']),
    landAcres: num(0.1, 10_000), waterLiters: num(0, 1e12), budgetInr: money, labourPersonDays: num(0, 1e7), crops: z.array(str(40)).max(14).default([]),
  }),
  (input) => optimiseFarm(input as never)
);

/* ───────────── Tournament ───────────── */
export const Tournament = farmModel('Tournament', {
  name: String, objective: String, days: Number, areaAcres: Number, seed: String, contenders: [Mixed], status: String, results: [Mixed], error: String,
});

async function runQueued(docId: unknown) {
  const doc: Doc = await Tournament.findById(docId);
  if (!doc) return;
  try {
    doc.results = runTournament(doc.contenders, { seed: doc.seed, days: doc.days, areaAcres: doc.areaAcres, objective: doc.objective });
    doc.status = 'done';
  } catch (err) {
    doc.status = 'failed';
    doc.error = err instanceof Error ? err.message : 'Simulation failed';
  }
  await doc.save().catch(() => undefined); // the record may have been deleted meanwhile
}

const tournamentRouter = farmResource({
  model: Tournament,
  schema: z.object({
    name, objective: z.enum(OBJECTIVES), days: int(10, 365).default(120), areaAcres: num(0.05, 10_000), seed: str(60).default('season-1'),
    contenders: z.array(z.object({ name, cropName: str(40), irrigationMethod: z.enum(['drip', 'sprinkler', 'flood', 'manual']), irrigationThreshold: num(0, 90) })).min(2).max(8),
  }),
  prepare: (data) => { data.status = 'queued'; data.results = []; },
  // In-process background job: the request returns at once and the client polls for status.
  afterCreate: async (doc) => { setImmediate(() => void runQueued(doc._id)); },
  afterUpdate: async (doc) => { setImmediate(() => void runQueued(doc._id)); },
});

/* ───────────── Drones ───────────── */
export const Drone = farmModel('Drone', { name: String, batteryPercent: Number, batteryMinutes: Number, speedMs: Number, swathM: Number });
export const DroneMission = farmModel('DroneMission', {
  droneId: oid('Drone', true), plotId: oid('FarmPlot', true), kind: String, scheduledAt: Date, status: { type: String, default: 'scheduled' },
  plan: Mixed, elapsedSeconds: { type: Number, default: 0 }, resumedAt: Date, report: Mixed,
});
const droneRouter = farmResource({
  model: Drone,
  schema: z.object({ name, batteryPercent: num(0, 100).default(100), batteryMinutes: num(5, 180).default(25), speedMs: num(1, 25).default(6), swathM: num(1, 100).default(12) }),
  beforeDelete: async (doc) => {
    if (await DroneMission.exists({ droneId: doc._id, status: { $in: ['running', 'paused'] } })) throw ApiError.conflict('Cancel the active mission first');
  },
});

const SPEED_UP = 10; // one real second is ten simulated seconds
const flown = (m: Doc) => Math.min(m.plan.durationSeconds, m.elapsedSeconds + (m.status === 'running' ? ((Date.now() - m.resumedAt.getTime()) / 1000) * SPEED_UP : 0));

async function finishMission(mission: Doc) {
  const plot = await FarmPlot.findById(mission.plotId);
  const drone: Doc = await Drone.findById(mission.droneId);
  mission.status = 'completed';
  mission.elapsedSeconds = mission.plan.durationSeconds;
  if (drone) {
    drone.batteryPercent = Math.max(0, Math.round(drone.batteryPercent - mission.plan.batteryUsePercent));
    await drone.save();
  }
  if (!plot) return;
  // A 6×6 overlay derived from the plot's simulated state. It is not imagery.
  const base = mission.kind === 'irrigation' ? plot.soilMoisture : mission.kind === 'pest' ? plot.stressScore : 100 - plot.stressScore;
  const cells = Array.from({ length: 36 }, (_, i) => Math.max(0, Math.min(100, Math.round(base + Math.sin(i * 12.9 + plot.areaInAcres * 7) * 12))));
  mission.report = {
    simulated: true, coveragePercent: 100, cells, average: Math.round(cells.reduce((s, v) => s + v, 0) / 36),
    findings: [
      mission.kind === 'irrigation' ? `Average simulated soil moisture is ${Math.round(base)}%.` : `Plot health is ${plot.healthStatus} with stress ${plot.stressScore}/100.`,
      'Values come from the digital twin, not from a camera. Walk the field before acting.',
    ],
  };
}

const missionRouter = farmResource({
  model: DroneMission,
  refs: { droneId: Drone },
  schema: z.object({ droneId: id, plotId: id, kind: z.enum(['health', 'irrigation', 'pest']), scheduledAt: date.default(() => new Date()) }),
  prepare: async (data, ctx, existing) => {
    if (existing && existing.status !== 'scheduled') throw ApiError.conflict('Only scheduled missions can be edited');
    const drone: Doc = await Drone.findOne({ _id: data.droneId ?? existing.droneId, farmId: ctx.farm._id });
    const plot = await FarmPlot.findOne({ _id: data.plotId ?? existing.plotId, farmId: ctx.farm._id });
    if (!drone || !plot) throw ApiError.badRequest('Drone and plot must belong to this farm');
    data.plan = planDroneMission({ areaAcres: plot.areaInAcres, swathM: drone.swathM, speedMs: drone.speedMs, batteryPercent: drone.batteryPercent, batteryMinutes: drone.batteryMinutes });
  },
  present: (doc) => ({ ...doc.toObject(), progressPercent: doc.status === 'completed' ? 100 : Math.round((flown(doc) / doc.plan.durationSeconds) * 100) }),
  extend: (router) => {
    router.post('/:id/:action', asyncHandler(async (req, res) => {
      const action = z.enum(['start', 'pause', 'resume', 'cancel', 'sync', 'recharge']).parse(req.params.action);
      const { doc } = await ownedDoc(DroneMission, req.params.id, req.user!, true);
      const need = (...states: string[]) => { if (!states.includes(doc.status)) throw ApiError.conflict(`Cannot ${action} a ${doc.status} mission`); };
      if (action === 'start' || action === 'resume') {
        need(action === 'start' ? 'scheduled' : 'paused');
        const drone: Doc = await Drone.findById(doc.droneId);
        if (!drone || drone.batteryPercent - doc.plan.batteryUsePercent < 10) throw ApiError.badRequest('Not enough battery for this mission; recharge first');
        if (await DroneMission.exists({ droneId: doc.droneId, status: 'running' })) throw ApiError.conflict('This drone is already flying');
        doc.status = 'running';
        doc.resumedAt = new Date();
      } else if (action === 'pause') {
        need('running');
        doc.elapsedSeconds = flown(doc);
        doc.status = 'paused';
      } else if (action === 'cancel') {
        need('scheduled', 'running', 'paused');
        doc.elapsedSeconds = flown(doc);
        doc.status = 'cancelled';
      } else if (action === 'recharge') {
        await Drone.updateOne({ _id: doc.droneId }, { batteryPercent: 100 });
      } else if (doc.status === 'running' && flown(doc) >= doc.plan.durationSeconds) {
        await finishMission(doc);
      }
      await doc.save();
      sendSuccess(res, { ...doc.toObject(), progressPercent: doc.status === 'completed' ? 100 : Math.round((flown(doc) / doc.plan.durationSeconds) * 100) });
    }));
  },
});

/* ───────────── Soil laboratory ───────────── */
const SOIL_KEYS = ['ph', 'nitrogen', 'phosphorus', 'potassium', 'organicMatter', 'ec', 'moistureRetention', 'salinity', 'temperatureC'] as const;
export const SoilSample = farmModel('SoilSample', {
  plotId: oid('FarmPlot', true), source: String, sampledAt: Date, labName: String, texture: String, reportFile: String,
  ...Object.fromEntries(SOIL_KEYS.map((k) => [k, Number])),
}, [[{ farmId: 1, plotId: 1, sampledAt: -1 }]]);
const reading = (min: number, max: number) => num(min, max).optional();
const presentSample = (doc: Doc) => {
  const sample = doc.toObject();
  delete sample.reportFile;
  return { ...sample, hasReport: Boolean(doc.reportFile), analysis: analyseSoil(sample, getCropRegistry()) };
};
const soilRouter = farmResource({
  model: SoilSample, filters: ['plotId', 'source'], sort: { sampledAt: -1 },
  schema: z.object({
    plotId: id, source: z.enum(['lab_report', 'manual', 'virtual']), sampledAt: date.default(() => new Date()), labName: str().optional(),
    texture: z.enum(['', 'sand', 'loamy_sand', 'sandy_loam', 'loam', 'silt_loam', 'clay_loam', 'clay']).optional(),
    ph: reading(0, 14), nitrogen: reading(0, 5000), phosphorus: reading(0, 1000), potassium: reading(0, 5000), organicMatter: reading(0, 100),
    ec: reading(0, 50), moistureRetention: reading(0, 100), salinity: reading(0, 100), temperatureC: reading(-10, 60),
  }),
  present: presentSample,
  prepare: async (data, ctx, existing) => {
    // A virtual sample copies the twin's simulated values, so it can never be mistaken for a lab result.
    if ((data.source ?? existing?.source) === 'virtual' && !existing) {
      const plot = await FarmPlot.findOne({ _id: data.plotId, farmId: ctx.farm._id });
      if (plot) Object.assign(data, { ph: plot.soilPh, nitrogen: Math.round(plot.nitrogen * 3), phosphorus: Math.round(plot.phosphorus * 0.4), potassium: Math.round(plot.potassium * 3.5), temperatureC: plot.soilTemperature, labName: '' });
    } else if (existing && data.source && (data.source === 'virtual') !== (existing.source === 'virtual')) {
      throw ApiError.badRequest('A simulated sample cannot be turned into a real result, or the reverse');
    }
  },
  extend: (router) => {
    router.post('/:id/report', receiptUpload.single('receipt'), asyncHandler(async (req, res) => {
      try {
        if (!req.file) throw ApiError.badRequest('Choose a report file');
        if (!hasAllowedSignature(req.file.path)) throw ApiError.badRequest('The file content is not a PNG, JPEG, WEBP or PDF');
        const { doc } = await ownedDoc(SoilSample, req.params.id, req.user!, true);
        if (doc.source === 'virtual') throw ApiError.badRequest('A lab report cannot be attached to a simulated sample');
        doc.reportFile = req.file.filename;
        doc.source = 'lab_report';
        await doc.save();
        sendSuccess(res, presentSample(doc));
      } catch (err) {
        if (req.file) fs.rmSync(req.file.path, { force: true });
        throw err;
      }
    }));
    router.get('/:id/report', asyncHandler(async (req, res) => {
      const { doc } = await ownedDoc(SoilSample, req.params.id, req.user!);
      if (!doc.reportFile) throw ApiError.notFound('No report attached');
      res.download(path.join(path.resolve(env.uploadDir), path.basename(doc.reportFile)));
    }));
  },
});

/* ───────────── Greenhouse and hydroponics ───────────── */
export const Greenhouse = farmModel('Greenhouse', {
  name: String, cropName: String, lengthM: Number, widthM: Number, heightM: Number, targetTempC: Number, ventilationPercent: Number, fanOnAboveC: Number,
  lightStartHour: Number, lightHours: Number, irrigationLitersPerM2: Number, co2Ppm: Number, outsideTempC: Number, outsideHumidity: Number, tariffInr: Number, result: Mixed,
});
const greenhouseRouter = computed(
  Greenhouse,
  z.object({
    name, cropName: z.enum(Object.keys(GREENHOUSE_CROPS) as [string]), lengthM: num(2, 500), widthM: num(2, 200), heightM: num(2, 12).default(4),
    targetTempC: num(5, 40).default(24), ventilationPercent: num(0, 100).default(40), fanOnAboveC: num(10, 45).default(30), lightStartHour: int(0, 23).default(6),
    lightHours: num(0, 24).default(6), irrigationLitersPerM2: num(0, 30).default(4), co2Ppm: num(300, 2000).default(420), outsideTempC: num(-10, 48).default(30),
    outsideHumidity: num(5, 100).default(55), tariffInr: num(0, 100).default(8),
  }),
  (input) => simulateGreenhouseDay(input as never)
);

export const HydroponicSystem = farmModel('HydroponicSystem', {
  name: String, type: String, cropName: String, racks: Number, levels: Number, plantsPerLevel: Number, reservoirLiters: Number, levelLiters: Number,
  ph: Number, ec: Number, waterTempC: Number, lightHours: Number, pumpMinutesPerHour: Number, growthPercent: Number, day: Number, metrics: Mixed, history: [Mixed],
});
const hydroState = (d: Doc) => ({
  cropName: d.cropName, plants: d.racks * d.levels * d.plantsPerLevel, reservoirLiters: d.reservoirLiters, levelLiters: d.levelLiters, ph: d.ph, ec: d.ec,
  waterTempC: d.waterTempC, lightHours: d.lightHours, pumpMinutesPerHour: d.pumpMinutesPerHour, growthPercent: d.growthPercent, day: d.day,
});
const presentHydro = (doc: Doc) => {
  const { harvest } = stepHydroponics(hydroState(doc));
  return { ...doc.toObject(), plants: hydroState(doc).plants, harvest, range: HYDRO_CROPS[doc.cropName] };
};
const hydroRouter = farmResource({
  model: HydroponicSystem,
  schema: z.object({
    name, type: z.enum(['nft', 'dwc', 'drip', 'vertical']), cropName: z.enum(Object.keys(HYDRO_CROPS) as [string]), racks: int(1, 100), levels: int(1, 10),
    plantsPerLevel: int(1, 500), reservoirLiters: num(20, 100_000), levelLiters: num(0, 100_000).optional(), ph: num(3, 9).default(6), ec: num(0, 6).default(1.4),
    waterTempC: num(5, 40).default(22), lightHours: num(0, 24).default(16), pumpMinutesPerHour: num(0, 60).default(15),
  }),
  present: presentHydro,
  prepare: (data, _ctx, existing) => {
    const capacity = data.reservoirLiters ?? existing?.reservoirLiters;
    if (!existing) Object.assign(data, { levelLiters: data.levelLiters ?? capacity, growthPercent: 0, day: 0 });
    if ((data.levelLiters ?? existing?.levelLiters) > capacity) throw ApiError.badRequest('Water level cannot exceed the reservoir size');
  },
  extend: (router) => {
    router.post('/:id/step', asyncHandler(async (req, res) => {
      const { days } = z.object({ days: int(1, 30).default(1) }).parse(req.body);
      const { doc } = await ownedDoc(HydroponicSystem, req.params.id, req.user!, true);
      let state = hydroState(doc);
      for (let i = 0; i < days; i++) {
        const out = stepHydroponics(state);
        state = out.state;
        doc.metrics = out.metrics;
        doc.history.push({ day: state.day, ph: state.ph, ec: state.ec, levelLiters: state.levelLiters, growth: state.growthPercent, energyKwh: out.metrics.energyKwh, waterUsedLiters: out.metrics.waterUsedLiters });
      }
      const { levelLiters, ph, ec, growthPercent, day } = state;
      doc.set({ levelLiters, ph, ec, growthPercent, day, history: doc.history.slice(-120) });
      await doc.save();
      sendSuccess(res, presentHydro(doc));
    }));
  },
});

export const simulationModuleRoutes: Array<[string, ReturnType<typeof farmResource>]> = [
  ['/disasters', disasterRouter], ['/rotations', rotationRouter], ['/intercrops', intercropRouter], ['/pest-simulations', pestRouter],
  ['/energy-systems', energyRouter], ['/energy-readings', readingRouter], ['/emissions', emissionRouter], ['/carbon-goals', goalRouter],
  ['/insurance', insuranceRouter], ['/optimizations', optimiseRouter], ['/tournaments', tournamentRouter], ['/drones', droneRouter],
  ['/drone-missions', missionRouter], ['/soil-samples', soilRouter], ['/greenhouses', greenhouseRouter], ['/hydroponics', hydroRouter],
];

