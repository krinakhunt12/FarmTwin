import {
  STAGE_KC,
  createSeededRng,
  evaluateRecommendations,
  findCropProfile,
  findWaterSavingAlternative,
  getCropRegistry,
  simulateCropGrowthStep,
  simulateNextReading,
} from '@farmtwin/simulation-engine';
import type { AlertType, SensorReadingSnapshot, SensorType } from '@farmtwin/shared-types';
import { logger } from '../config/logger';
import {
  Budget, CropCycle, Expense, Farm, FarmPlot, IrrigationLog, IrrigationSchedule, Recommendation, Sensor,
  SensorReading, Simulation, SimulationSnapshot,
} from '../models';
import { emitFarmEvent } from '../sockets';
import { raiseAlert } from '../services/alerts.service';
import { adviseForPlot, forecastRainfallMm } from '../services/farm.service';
import { applyIrrigation } from '../services/irrigation.service';
import { getSettings } from '../services/settings.service';
import { tickHooks } from './hooks';

const activeLoops = new Map<string, NodeJS.Timeout>();
const inFlight = new Map<string, Promise<SensorReadingSnapshot | null>>();

const SENSOR_KEY_MAP: Record<SensorType, keyof SensorReadingSnapshot> = {
  soil_moisture: 'soilMoisture',
  soil_temperature: 'soilTemperature',
  air_temperature: 'airTemperature',
  humidity: 'humidity',
  soil_ph: 'soilPh',
  npk_nitrogen: 'nitrogen',
  npk_phosphorus: 'phosphorus',
  npk_potassium: 'potassium',
  light_intensity: 'lightIntensity',
  rainfall: 'rainfall',
  water_tank_level: 'waterTankLevel',
  water_flow: 'waterFlow',
};

const RULE_ALERTS: Record<string, AlertType> = {
  RULE_LOW_MOISTURE: 'low_soil_moisture',
  RULE_HEAT_STRESS: 'high_temperature',
  RULE_PH_OUT_OF_RANGE: 'abnormal_soil_ph',
  RULE_LOW_WATER_TANK: 'low_water_tank',
  RULE_BUDGET_ALERT: 'budget_exceeded',
  RULE_WATERLOGGING: 'waterlogging_risk',
};
const FARM_LEVEL_RULES = new Set(['RULE_LOW_WATER_TANK', 'RULE_BUDGET_ALERT', 'RULE_RAIN_EXPECTED']);

function healthFromStress(stress: number): 'optimal' | 'moderate' | 'stressed' | 'critical' {
  if (stress < 20) return 'optimal';
  if (stress < 42) return 'moderate';
  if (stress < 68) return 'stressed';
  return 'critical';
}

const round = (v: number, d = 1) => Number(v.toFixed(d));

/** Runs due schedules, sends reminders and, when enabled, irrigates thirsty plots automatically. */
async function runIrrigationAutomation(farm: InstanceType<typeof Farm>, plots: InstanceType<typeof FarmPlot>[]) {
  const farmId = farm._id.toString();
  const userId = farm.ownerId.toString();
  const byId = new Map(plots.map((p) => [p._id.toString(), p]));
  let liters = 0;

  const upcoming = await IrrigationSchedule.find({
    farmId: farm._id,
    status: 'scheduled',
    scheduledAt: { $lte: new Date(Date.now() + 24 * 3600 * 1000) },
  });
  for (const schedule of upcoming) {
    const plot = byId.get(schedule.plotId.toString());
    if (!plot) continue;
    if (schedule.scheduledAt.getTime() > Date.now()) {
      await raiseAlert({
        userId, farmId, plotId: plot._id.toString(), type: 'irrigation_reminder', severity: 'info',
        title: `Irrigation due soon: ${plot.name}`,
        message: `A ${schedule.method} cycle is scheduled for ${schedule.scheduledAt.toLocaleString('en-IN')}.`,
      });
      continue;
    }
    try {
      const done = await applyIrrigation({
        farm, plot, method: schedule.method, volumeLiters: schedule.volumeLiters,
        durationMinutes: schedule.durationMinutes, source: 'scheduled',
      });
      liters += done.volumeLiters;
      schedule.status = 'completed';
    } catch {
      schedule.status = 'cancelled';
    }
    await schedule.save();
  }

  if (farm.autoIrrigation) {
    const latest = await SensorReading.findOne({ farmId: farm._id }).sort({ timestamp: -1 });
    const rain = await forecastRainfallMm(farmId);
    for (const plot of plots) {
      const advice = adviseForPlot(farm, plot, {
        temperatureC: latest?.airTemperature, humidity: latest?.humidity, forecastRainfallMm: rain,
      });
      if ((advice.urgency === 'urgent' || advice.urgency === 'soon') && advice.recommendedVolumeLiters > 0
          && farm.currentTankLevelPercent > 1) {
        const done = await applyIrrigation({
          farm, plot, method: plot.irrigationMethod, volumeLiters: advice.recommendedVolumeLiters,
          durationMinutes: advice.durationMinutes, source: 'auto',
        });
        liters += done.volumeLiters;
      }
    }
  }
  return liters;
}

async function tick(farmId: string): Promise<SensorReadingSnapshot | null> {
  const farm = await Farm.findById(farmId);
  if (!farm) return null;
  const sim = await Simulation.findOneAndUpdate(
    { farmId },
    { $setOnInsert: { userId: farm.ownerId, status: 'paused' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const [plots, sensors, prev, settings] = await Promise.all([
    FarmPlot.find({ farmId }),
    Sensor.find({ farmId }),
    SensorReading.findOne({ farmId }).sort({ timestamp: -1 }),
    getSettings(),
  ]);

  const irrigatedLiters = await runIrrigationAutomation(farm, plots);

  const hours = Math.max(1, Math.min(24, Math.round(sim.speedMultiplier)));
  const tuning = {
    evaporation: settings.evaporationFactor,
    uptake: settings.cropUptakeFactor,
    rainChance: settings.rainChanceFactor,
  };
  // Seed + tick number makes every run of a scenario reproducible.
  const weatherRng = createSeededRng(`${sim.seed}:${sim.tickCount}`);
  const rngs = plots.map((_, i) => createSeededRng(`${sim.seed}:${sim.tickCount}:${i}`));
  const state = plots.map((p) => ({
    soilMoisture: p.soilMoisture, soilTemperature: p.soilTemperature, soilPh: p.soilPh,
    nitrogen: p.nitrogen, phosphorus: p.phosphorus, potassium: p.potassium,
  }));
  const sums = plots.map(() => ({ moisture: 0, temp: 0, light: 0 }));
  const base = {
    season: sim.season, irrigationMethod: farm.irrigationMethod, tuning,
  };

  let hour = sim.simulatedHour;
  let rainTotal = 0;
  let weather!: SensorReadingSnapshot;
  let farmState: Partial<SensorReadingSnapshot> = prev
    ? { soilMoisture: prev.soilMoisture, soilTemperature: prev.soilTemperature, soilPh: prev.soilPh,
        nitrogen: prev.nitrogen, phosphorus: prev.phosphorus, potassium: prev.potassium }
    : {};

  for (let h = 0; h < hours; h++) {
    hour = (hour + 1) % 24;
    weather = simulateNextReading({
      ...base,
      previous: { ...farmState, waterTankLevel: farm.currentTankLevelPercent },
      hourOfDay: hour,
      soilType: farm.soilType,
      forceRainfallMm: sim.simulateRainfall && h === 0 ? 6 + weatherRng() * 10 : undefined,
      rng: weatherRng,
    });
    farmState = weather;
    rainTotal += weather.rainfall;
    plots.forEach((plot, i) => {
      const step = simulateNextReading({
        ...base,
        previous: state[i],
        hourOfDay: hour,
        soilType: plot.soilType,
        forceRainfallMm: weather.rainfall,
        cropWaterDemandFactor: STAGE_KC[plot.growthStage] ?? 1,
        rng: rngs[i],
      });
      state[i] = step;
      sums[i].moisture += step.soilMoisture;
      sums[i].temp += weather.airTemperature;
      sums[i].light += weather.lightIntensity;
    });
  }

  const totalArea = plots.reduce((s, p) => s + p.areaInAcres, 0);
  const weighted = (key: keyof (typeof state)[number], fallback: number) =>
    totalArea > 0
      ? plots.reduce((s, p, i) => s + (state[i][key] ?? fallback) * p.areaInAcres, 0) / totalArea
      : (weather[key] as number);

  farm.currentTankLevelPercent = round(Math.min(100, farm.currentTankLevelPercent + rainTotal * 0.25), 2);
  await farm.save();

  const soilMoisture = round(weighted('soilMoisture', 54));
  const reading: SensorReadingSnapshot = {
    ...weather,
    soilMoisture,
    soilTemperature: round(weighted('soilTemperature', 26)),
    soilPh: round(weighted('soilPh', 6.8), 2),
    nitrogen: round(weighted('nitrogen', 90)),
    phosphorus: round(weighted('phosphorus', 45)),
    potassium: round(weighted('potassium', 50)),
    rainfall: round(rainTotal, 2),
    waterTankLevel: round(farm.currentTankLevelPercent),
    waterFlow: round(irrigatedLiters / (hours * 60)),
    waterloggingRisk: round(Math.max(0, Math.min(1, (soilMoisture - 76) / 22)), 2),
    simulated: true,
    timestamp: new Date().toISOString(),
  };
  const readingDoc = await SensorReading.create({ ...reading, farmId: farm._id, timestamp: new Date() });

  const userId = farm.ownerId.toString();
  for (const sensor of sensors) {
    if (sensor.status === 'offline') continue;
    const plotIndex = plots.findIndex((p) => sensor.plotId && p._id.equals(sensor.plotId));
    const source: Partial<SensorReadingSnapshot> = plotIndex >= 0 ? { ...reading, ...state[plotIndex] } : reading;
    let value = Number(source[SENSOR_KEY_MAP[sensor.type]] ?? 0);
    if (sensor.faultInjection) {
      // A faulty probe reports an implausible value; the underlying field is unaffected.
      value = round(sensor.maxLimit + 5 + weatherRng() * 10);
      sensor.status = 'faulty';
      await raiseAlert({
        userId, farmId, plotId: sensor._id.toString(), type: 'sensor_malfunction', severity: 'warning',
        title: `Sensor malfunction: ${sensor.name}`,
        message: `${sensor.name} is reporting ${value} ${sensor.unit}, outside its limits.`,
      });
    } else {
      sensor.status = value < sensor.minLimit || value > sensor.maxLimit ? 'warning' : 'online';
    }
    sensor.lastValue = round(value, 2);
    sensor.lastReadingAt = readingDoc.timestamp;
    await sensor.save();
    emitFarmEvent(farmId, 'sensor:updated', {
      farmId, sensorId: sensor._id.toString(), reading, type: sensor.type,
      value: sensor.lastValue, unit: sensor.unit, status: sensor.status,
    });
  }

  const deltaDays = hours / 24;
  for (const [i, plot] of plots.entries()) {
    const crop = findCropProfile(plot.cropName);
    const s = state[i];
    const step = simulateCropGrowthStep({
      crop,
      currentPercent: plot.growthPercent,
      reading: {
        airTemperature: sums[i].temp / hours,
        soilMoisture: sums[i].moisture / hours,
        nitrogen: s.nitrogen ?? 90,
        phosphorus: s.phosphorus ?? 45,
        potassium: s.potassium ?? 50,
        // Averaging over day and night, so compare against a daylight-equivalent value.
        lightIntensity: hours >= 12 ? (sums[i].light / hours) * 2.5 : sums[i].light / hours,
      },
      deltaDays,
    });
    plot.soilMoisture = round(s.soilMoisture ?? plot.soilMoisture);
    plot.soilPh = s.soilPh ?? plot.soilPh;
    plot.soilTemperature = s.soilTemperature ?? plot.soilTemperature;
    plot.nitrogen = s.nitrogen ?? plot.nitrogen;
    plot.phosphorus = s.phosphorus ?? plot.phosphorus;
    plot.potassium = s.potassium ?? plot.potassium;
    plot.growthPercent = step.growthPercent;
    plot.growthStage = step.stage;
    plot.stressScore = step.stressScore;
    plot.healthStatus = healthFromStress(step.stressScore);
    await plot.save();

    const plotId = plot._id.toString();
    const cycle = await CropCycle.findOne({ plotId: plot._id, status: 'active' });
    let growthLagPercent = 0;
    if (cycle) {
      cycle.simulatedDays += deltaDays;
      const expected = Math.min(100, cycle.startPercent + (cycle.simulatedDays / crop.growthDurationDays) * 100);
      growthLagPercent = cycle.startPercent > 0 ? expected - step.growthPercent : 0;
      cycle.currentStage = step.stage;
      cycle.growthPercent = step.growthPercent;
      cycle.expectedHarvestAt = new Date(step.estimatedHarvestDate);
      cycle.stressHistory.push({ date: new Date(), stressScore: step.stressScore });
      if (cycle.stressHistory.length > 40) cycle.stressHistory.splice(0, cycle.stressHistory.length - 40);
      if (step.growthPercent >= 100) {
        cycle.status = 'harvested';
        cycle.actualHarvestAt = new Date();
      }
      await cycle.save();
    }
    emitFarmEvent(farmId, 'crop:growth-updated', {
      farmId, plotId, growthPercent: step.growthPercent, stage: step.stage, stressScore: step.stressScore,
    });

    if (step.stressScore > 55) {
      await raiseAlert({
        userId, farmId, plotId, type: 'crop_stress', severity: 'warning',
        title: `Crop stress: ${plot.name}`, message: `${plot.cropName} stress score is ${step.stressScore}/100.`,
      });
    }
    if (step.growthPercent >= 90) {
      await raiseAlert({
        userId, farmId, plotId, type: 'upcoming_harvest', severity: 'info',
        title: `Harvest approaching: ${plot.name}`,
        message: `${plot.cropName} is at ${step.growthPercent}% growth (about ${step.daysRemaining} days left).`,
      });
    }
  }

  await evaluateFarmRules(farm, plots, reading, settings.heatAlertMarginC, settings.alertCooldownMinutes);

  sim.simulatedHour = hour;
  sim.tickCount += 1;
  const previousSimDay = Math.floor((sim.simulatedHoursTotal ?? 0) / 24);
  sim.simulatedHoursTotal = (sim.simulatedHoursTotal ?? 0) + hours;
  sim.lastTickAt = new Date();
  const completed = plots.length > 0 && plots.every((p) => p.growthPercent >= 100);
  if (completed) sim.status = 'completed';
  await sim.save();
  if (completed) {
    stopSimulationLoop(farmId);
    emitFarmEvent(farmId, 'simulation:completed', { farmId, simulationId: sim._id.toString() });
  }
  if (sim.tickCount % 5 === 0) {
    await SimulationSnapshot.create({
      simulationId: sim._id, farmId: farm._id, tick: sim.tickCount,
      summary: {
        soilMoisture: reading.soilMoisture, airTemperature: reading.airTemperature,
        humidity: reading.humidity, waterTankLevel: reading.waterTankLevel,
      },
    });
  }
  for (const hook of tickHooks) {
    await hook({ farmId, previousSimDay, simDay: Math.floor(sim.simulatedHoursTotal / 24), reading })
      .catch((err) => logger.error('Tick hook failed', { farmId, err: String(err) }));
  }
  emitFarmEvent(farmId, 'farm:updated', { farmId, updatedAt: new Date().toISOString() });
  return reading;
}

async function evaluateFarmRules(
  farm: InstanceType<typeof Farm>,
  plots: InstanceType<typeof FarmPlot>[],
  reading: SensorReadingSnapshot,
  heatMargin: number,
  cooldownMinutes: number
) {
  const farmId = farm._id.toString();
  const userId = farm.ownerId.toString();
  const [spentAgg, budget, rain] = await Promise.all([
    Expense.aggregate([{ $match: { farmId: farm._id } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Budget.findOne({ farmId: farm._id }).sort({ createdAt: -1 }),
    forecastRainfallMm(farmId),
  ]);
  let spent = spentAgg[0]?.total ?? 0;
  if (budget) {
    const inPeriod = await Expense.aggregate([
      { $match: { farmId: farm._id, date: { $gte: budget.startDate, $lte: budget.endDate } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    spent = inPeriod[0]?.total ?? 0;
  }
  const budgetUtil = budget && budget.limitAmount > 0 ? (spent / budget.limitAmount) * 100 : 0;
  const cutoff = new Date(Date.now() - cooldownMinutes * 60000);

  for (const [index, plot] of plots.entries()) {
    const crop = findCropProfile(plot.cropName);
    const cycle = await CropCycle.findOne({ plotId: plot._id, status: 'active' });
    const lag = cycle && cycle.startPercent > 0
      ? Math.min(100, cycle.startPercent + (cycle.simulatedDays / crop.growthDurationDays) * 100) - plot.growthPercent
      : 0;
    const recs = evaluateRecommendations({
      // The administrator's heat margin shifts the engine's fixed +5 °C rule.
      crop: { ...crop, tempOptimalMax: crop.tempOptimalMax + heatMargin - 5 },
      reading: {
        ...reading,
        soilMoisture: plot.soilMoisture,
        soilPh: plot.soilPh,
        waterloggingRisk: Math.max(0, Math.min(1, (plot.soilMoisture - 76) / 22)),
      },
      forecastRainfallMm: rain,
      budgetUtilizationPercent: budgetUtil,
      growthLagPercent: lag,
      waterSavingAlternative: findWaterSavingAlternative(plot.cropName, plot.soilType, getCropRegistry()),
    });

    for (const r of recs) {
      const farmLevel = FARM_LEVEL_RULES.has(r.ruleId);
      if (farmLevel && index > 0) continue;
      const plotId = farmLevel ? null : plot._id;
      // Advice about crop choice only needs to appear once a week.
      const since = r.ruleId === 'RULE_WATER_SAVING_ALTERNATIVE' ? new Date(Date.now() - 7 * 86400000) : cutoff;
      if (!(await Recommendation.exists({ farmId: farm._id, plotId, ruleId: r.ruleId, createdAt: { $gte: since } }))) {
        const doc = await Recommendation.create({ farmId: farm._id, plotId, ...r, status: 'active', source: 'engine' });
        emitFarmEvent(farmId, 'recommendation:created', {
          farmId, id: doc._id.toString(), ruleId: doc.ruleId, severity: doc.severity,
          title: doc.title, suggestedAction: doc.suggestedAction,
        });
      }
      const type = RULE_ALERTS[r.ruleId];
      if (type && r.severity !== 'info') {
        await raiseAlert({
          userId, farmId, plotId: plotId?.toString(), type, severity: r.severity,
          title: farmLevel ? r.title : `${r.title} (${plot.name})`, message: r.explanation,
        });
      }
    }
  }
}

/** One simulation step. Concurrent requests for the same farm share the in-progress step. */
export function runSimulationTick(farmId: string): Promise<SensorReadingSnapshot | null> {
  const running = inFlight.get(farmId);
  if (running) return running;
  const next = tick(farmId).finally(() => inFlight.delete(farmId));
  inFlight.set(farmId, next);
  return next;
}

function schedule(farmId: string, intervalMs: number) {
  stopSimulationLoop(farmId);
  const safe = Math.max(2000, Math.min(60000, intervalMs));
  activeLoops.set(
    farmId,
    setInterval(() => {
      runSimulationTick(farmId).catch((err) => logger.error('Simulation tick failed', { farmId, err: String(err) }));
    }, safe)
  );
}

export async function startSimulationLoop(params: {
  farmId: string;
  userId: string;
  seed: string;
  speedMultiplier: number;
  intervalMs: number;
  season: 'kharif' | 'rabi' | 'zaid' | 'annual';
  simulateRainfall: boolean;
}) {
  stopSimulationLoop(params.farmId);
  let sim = await Simulation.findOne({ farmId: params.farmId });
  if (!sim) sim = new Simulation({ farmId: params.farmId, userId: params.userId });
  // A new seed starts the random sequence from the beginning.
  if (sim.seed !== params.seed) sim.tickCount = 0;
  Object.assign(sim, {
    seed: params.seed,
    speedMultiplier: params.speedMultiplier,
    intervalMs: params.intervalMs,
    season: params.season,
    simulateRainfall: params.simulateRainfall,
    status: 'running',
    startedAt: new Date(),
  });
  await sim.save();

  await runSimulationTick(params.farmId);
  schedule(params.farmId, params.intervalMs);
  emitFarmEvent(params.farmId, 'simulation:started', {
    farmId: params.farmId, simulationId: sim._id.toString(), speedMultiplier: sim.speedMultiplier, seed: sim.seed,
  });
  return Simulation.findById(sim._id);
}

/** Restarts the loops of simulations that were running before a server restart. */
export async function resumeSimulations(): Promise<void> {
  const running = await Simulation.find({ status: 'running' });
  running.forEach((sim) => schedule(sim.farmId.toString(), sim.intervalMs));
}

export function stopSimulationLoop(farmId: string): void {
  clearInterval(activeLoops.get(farmId));
  activeLoops.delete(farmId);
}

export async function pauseSimulation(farmId: string) {
  stopSimulationLoop(farmId);
  const sim = await Simulation.findOneAndUpdate(
    { farmId },
    { $set: { status: 'paused', pausedAt: new Date() } },
    { new: true }
  );
  if (sim) emitFarmEvent(farmId, 'simulation:paused', { farmId, simulationId: sim._id.toString() });
  return sim;
}

export function stopAllSimulations(): void {
  activeLoops.forEach((timer) => clearInterval(timer));
  activeLoops.clear();
}
