import { Router } from 'express';
import {
  createIrrigationScheduleSchema,
  createScenarioSchema,
  createSensorSchema,
  updateSensorSchema,
  simulationControlSchema,
  triggerManualIrrigationSchema,
  whatIfParametersSchema,
} from '@farmtwin/validation';
import { compareWhatIfScenario } from '@farmtwin/simulation-engine';
import { adviseForPlot, forecastRainfallMm } from '../services/farm.service';
import { applyIrrigation } from '../services/irrigation.service';
import {
  Expense,
  Farm,
  FarmPlot,
  IrrigationLog,
  IrrigationSchedule,
  Sensor,
  SensorReading,
  Simulation,
  SimulationScenario,
} from '../models';
import { authenticate, canAccessFarm, validate } from '../middleware';
import { pauseSimulation, runSimulationTick, startSimulationLoop } from '../simulation/manager';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';

// Sensors
export const sensorRouter = Router();
sensorRouter.use(authenticate);

sensorRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId query parameter is required');
    await canAccessFarm(farmId, req.user!, false);
    const sensors = await Sensor.find({ farmId }).sort({ type: 1 });
    sendSuccess(res, sensors, 200, { disclaimer: 'All sensor readings are simulated virtual IoT telemetry.' });
  })
);

sensorRouter.post(
  '/',
  validate(createSensorSchema),
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.body.farmId, req.user!, true);
    if (req.body.plotId && !(await FarmPlot.exists({ _id: req.body.plotId, farmId: req.body.farmId }))) {
      throw ApiError.badRequest('That plot does not belong to this farm');
    }
    const sensor = await Sensor.create({ ...req.body, plotId: req.body.plotId || null, isSimulated: true });
    sendSuccess(res, sensor, 201);
  })
);

sensorRouter.patch(
  '/:id',
  validate(updateSensorSchema),
  asyncHandler(async (req, res) => {
    const sensor = await Sensor.findById(req.params.id);
    if (!sensor) throw ApiError.notFound('Sensor not found');
    await canAccessFarm(sensor.farmId.toString(), req.user!, true);
    Object.assign(sensor, req.body);
    if (req.body.faultInjection === false) sensor.status = 'online';
    await sensor.save();
    sendSuccess(res, sensor);
  })
);

sensorRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const sensor = await Sensor.findById(req.params.id);
    if (!sensor) throw ApiError.notFound('Sensor not found');
    await canAccessFarm(sensor.farmId.toString(), req.user!, true);
    await Sensor.deleteOne({ _id: sensor._id });
    sendSuccess(res, { deleted: true });
  })
);

// Sensor Readings
export const sensorReadingRouter = Router();
sensorReadingRouter.use(authenticate);

sensorReadingRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId query parameter is required');
    await canAccessFarm(farmId, req.user!, false);
    const limit = Math.min(200, Math.max(5, Number(req.query.limit ?? 48)));
    const filter: Record<string, unknown> = { farmId };
    const from = new Date(String(req.query.from ?? ''));
    if (!Number.isNaN(from.getTime())) filter.timestamp = { $gte: from };
    const readings = await SensorReading.find(filter).sort({ timestamp: -1 }).limit(limit);
    sendSuccess(res, readings.reverse(), 200, {
      disclaimer: 'Simulated virtual IoT sensor readings — not collected from physical hardware.',
    });
  })
);

// Simulations
export const simulationRouter = Router();
simulationRouter.use(authenticate);

simulationRouter.get(
  '/:farmId/status',
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.params.farmId, req.user!, false);
    const sim = await Simulation.findOne({ farmId: req.params.farmId });
    sendSuccess(res, sim ?? { farmId: req.params.farmId, status: 'paused', tickCount: 0, speedMultiplier: 1 });
  })
);

simulationRouter.post(
  '/start',
  validate(simulationControlSchema),
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.body.farmId, req.user!, true);
    const sim = await startSimulationLoop({ ...req.body, userId: req.user!.sub });
    sendSuccess(res, sim);
  })
);

simulationRouter.post(
  '/pause',
  asyncHandler(async (req, res) => {
    const farmId = String(req.body?.farmId ?? '');
    if (!farmId) throw ApiError.badRequest('farmId is required');
    await canAccessFarm(farmId, req.user!, true);
    const sim = await pauseSimulation(farmId);
    sendSuccess(res, sim ?? { status: 'paused' });
  })
);

simulationRouter.post(
  '/tick',
  asyncHandler(async (req, res) => {
    const farmId = String(req.body?.farmId ?? '');
    if (!farmId) throw ApiError.badRequest('farmId is required');
    await canAccessFarm(farmId, req.user!, true);
    const reading = await runSimulationTick(farmId);
    sendSuccess(res, reading, 200, { disclaimer: 'Simulated environmental tick executed.' });
  })
);

// What-If Scenarios
export const scenarioRouter = Router();
scenarioRouter.use(authenticate);

async function computeScenarioComparison(
  farmId: string,
  plotId: string | null | undefined,
  params: import('@farmtwin/shared-types').WhatIfParameters
) {
  const farm = await Farm.findById(farmId);
  if (!farm) throw ApiError.notFound('Farm not found');
  const plot = plotId ? await FarmPlot.findOne({ _id: plotId, farmId }) : await FarmPlot.findOne({ farmId });
  const latest = await SensorReading.findOne({ farmId }).sort({ timestamp: -1 });
  const expenses = await Expense.aggregate([
    { $match: { farmId: farm._id } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);

  return compareWhatIfScenario(
    {
      cropName: plot?.cropName ?? 'Groundnut',
      areaAcres: plot?.areaInAcres ?? farm.areaInAcres,
      soilType: plot?.soilType ?? farm.soilType,
      irrigationMethod: plot?.irrigationMethod ?? farm.irrigationMethod,
      temperatureC: latest?.airTemperature ?? 30,
      soilMoisture: plot?.soilMoisture ?? latest?.soilMoisture ?? 52,
      humidity: latest?.humidity ?? 56,
      soilPh: plot?.soilPh ?? latest?.soilPh ?? 6.8,
      nitrogen: plot?.nitrogen ?? latest?.nitrogen ?? 85,
      phosphorus: plot?.phosphorus ?? latest?.phosphorus ?? 45,
      potassium: plot?.potassium ?? latest?.potassium ?? 50,
      baselineExpenseInr: expenses[0]?.total ?? 0,
      sellingPricePerKgInr: farm.priceOverrides?.get(plot?.cropName ?? 'Groundnut'),
      growthProgressPercent: plot?.growthPercent ?? 60,
    },
    params
  );
}

scenarioRouter.post(
  '/preview',
  asyncHandler(async (req, res) => {
    const farmId = String(req.body?.farmId ?? '');
    if (!farmId) throw ApiError.badRequest('farmId is required');
    await canAccessFarm(farmId, req.user!, false);
    const parsedParams = whatIfParametersSchema.parse(req.body?.parameters ?? {});
    const comparison = await computeScenarioComparison(farmId, req.body?.plotId, parsedParams);
    sendSuccess(res, comparison, 200, {
      disclaimer: 'What-if projections are isolated heuristic simulations and do not alter your live farm.',
    });
  })
);

scenarioRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (farmId) {
      await canAccessFarm(farmId, req.user!, false);
      const list = await SimulationScenario.find({ farmId }).sort({ createdAt: -1 });
      return sendSuccess(res, list);
    }
    const list = await SimulationScenario.find({ ownerId: req.user!.sub }).sort({ createdAt: -1 });
    sendSuccess(res, list);
  })
);

scenarioRouter.post(
  '/',
  validate(createScenarioSchema),
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.body.farmId, req.user!, false);
    const comparison = await computeScenarioComparison(req.body.farmId, req.body.plotId, req.body.parameters);
    const scenario = await SimulationScenario.create({
      ...req.body,
      ownerId: req.user!.sub,
      comparison,
    });
    sendSuccess(res, scenario, 201);
  })
);

scenarioRouter.post(
  '/:id/duplicate',
  asyncHandler(async (req, res) => {
    const existing = await SimulationScenario.findById(req.params.id);
    if (!existing) throw ApiError.notFound('Scenario not found');
    if (existing.ownerId.toString() !== req.user!.sub && req.user!.role !== 'admin') {
      throw ApiError.forbidden();
    }
    const copy = await SimulationScenario.create({
      farmId: existing.farmId,
      plotId: existing.plotId,
      ownerId: req.user!.sub,
      name: `${existing.name} (Copy)`,
      description: existing.description,
      parameters: existing.parameters,
      comparison: existing.comparison,
    });
    sendSuccess(res, copy, 201);
  })
);

scenarioRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await SimulationScenario.findById(req.params.id);
    if (!existing) throw ApiError.notFound('Scenario not found');
    if (existing.ownerId.toString() !== req.user!.sub && req.user!.role !== 'admin') {
      throw ApiError.forbidden();
    }
    if (typeof req.body.name === 'string') existing.name = req.body.name.trim();
    if (typeof req.body.description === 'string') existing.description = req.body.description.trim();
    if (req.body.parameters) {
      existing.parameters = whatIfParametersSchema.parse(req.body.parameters);
      existing.comparison = await computeScenarioComparison(
        existing.farmId.toString(),
        existing.plotId?.toString(),
        existing.parameters
      );
    }
    await existing.save();
    sendSuccess(res, existing);
  })
);

scenarioRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await SimulationScenario.findById(req.params.id);
    if (!existing) throw ApiError.notFound('Scenario not found');
    if (existing.ownerId.toString() !== req.user!.sub && req.user!.role !== 'admin') {
      throw ApiError.forbidden();
    }
    await SimulationScenario.deleteOne({ _id: existing._id });
    sendSuccess(res, { deleted: true });
  })
);

// Irrigation
export const irrigationRouter = Router();
irrigationRouter.use(authenticate);

irrigationRouter.patch(
  '/auto',
  asyncHandler(async (req, res) => {
    const farm = await canAccessFarm(String(req.body?.farmId ?? ''), req.user!, true);
    farm.autoIrrigation = req.body?.enabled === true;
    await farm.save();
    sendSuccess(res, { autoIrrigation: farm.autoIrrigation });
  })
);

irrigationRouter.get(
  '/advice',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId is required');
    const farm = await canAccessFarm(farmId, req.user!, false);
    const [plots, latest] = await Promise.all([
      FarmPlot.find({ farmId }),
      SensorReading.findOne({ farmId }).sort({ timestamp: -1 }),
    ]);

    const rain = await forecastRainfallMm(farmId);
    const advice = plots.map((plot) => ({
      plotId: plot._id.toString(),
      plotName: plot.name,
      cropName: plot.cropName,
      currentMoisture: plot.soilMoisture,
      method: plot.irrigationMethod,
      advice: adviseForPlot(farm, plot, {
        temperatureC: latest?.airTemperature, humidity: latest?.humidity, forecastRainfallMm: rain,
      }),
    }));
    sendSuccess(res, {
      tankAvailableLiters: Math.round((farm.waterTankCapacityLiters * farm.currentTankLevelPercent) / 100),
      tankLevelPercent: farm.currentTankLevelPercent,
      autoIrrigation: farm.autoIrrigation,
      forecastRainfallMm: rain,
      plots: advice,
    });
  })
);

irrigationRouter.get(
  '/schedules',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId is required');
    await canAccessFarm(farmId, req.user!, false);
    const schedules = await IrrigationSchedule.find({ farmId }).sort({ scheduledAt: 1 });
    sendSuccess(res, schedules);
  })
);

irrigationRouter.post(
  '/schedules',
  validate(createIrrigationScheduleSchema),
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.body.farmId, req.user!, true);
    if (!(await FarmPlot.exists({ _id: req.body.plotId, farmId: req.body.farmId }))) {
      throw ApiError.badRequest('That plot does not belong to this farm');
    }
    const schedule = await IrrigationSchedule.create({
      ...req.body,
      scheduledAt: new Date(req.body.scheduledAt),
    });
    sendSuccess(res, schedule, 201);
  })
);

irrigationRouter.delete(
  '/schedules/:id',
  asyncHandler(async (req, res) => {
    const sch = await IrrigationSchedule.findById(req.params.id);
    if (!sch) throw ApiError.notFound('Schedule not found');
    await canAccessFarm(sch.farmId.toString(), req.user!, true);
    await IrrigationSchedule.deleteOne({ _id: sch._id });
    sendSuccess(res, { deleted: true });
  })
);

irrigationRouter.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (!farmId) throw ApiError.badRequest('farmId is required');
    await canAccessFarm(farmId, req.user!, false);
    const logs = await IrrigationLog.find({ farmId }).sort({ executedAt: -1 }).limit(60);
    sendSuccess(res, logs);
  })
);

irrigationRouter.post(
  '/trigger',
  validate(triggerManualIrrigationSchema),
  asyncHandler(async (req, res) => {
    const farm = await canAccessFarm(req.body.farmId, req.user!, true);
    const plot = await FarmPlot.findOne({ _id: req.body.plotId, farmId: farm._id });
    if (!plot) throw ApiError.notFound('Plot not found');

    const result = await applyIrrigation({
      farm, plot, method: req.body.method, volumeLiters: req.body.volumeLiters,
      durationMinutes: req.body.durationMinutes, source: 'manual',
    });
    sendSuccess(res, result, 201);
  })
);
