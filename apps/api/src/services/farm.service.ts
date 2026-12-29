import { calculateIrrigationAdvice, findCropProfile } from '@farmtwin/simulation-engine';
import {
  Budget, CropCycle, Expense, Farm, FarmPlot, IrrigationLog, IrrigationSchedule, Notification, Recommendation,
  Report, Sensor, SensorReading, Simulation, SimulationScenario, SimulationSnapshot, WeatherRecord, YieldEstimate,
} from '../models';
import { farmScopedModels } from '../modules/core';
import { stopSimulationLoop } from '../simulation/manager';

export async function deleteFarmCascade(farmIds: Array<InstanceType<typeof Farm>['_id']>): Promise<void> {
  if (farmIds.length === 0) return;
  farmIds.forEach((id) => stopSimulationLoop(id.toString()));
  const filter = { farmId: { $in: farmIds } };
  const models = [
    Budget, CropCycle, Expense, FarmPlot, IrrigationLog, IrrigationSchedule, Notification, Recommendation, Report,
    Sensor, SensorReading, Simulation, SimulationScenario, SimulationSnapshot, WeatherRecord, YieldEstimate,
  ];
  await Promise.all([...models, ...farmScopedModels].map((m) => (m as typeof Budget).deleteMany(filter)));
  await Farm.deleteMany({ _id: { $in: farmIds } });
}

/** Irrigation advice for one plot from the latest conditions. */
export function adviseForPlot(
  farm: InstanceType<typeof Farm>,
  plot: InstanceType<typeof FarmPlot>,
  conditions: { temperatureC?: number; humidity?: number; forecastRainfallMm?: number }
) {
  return calculateIrrigationAdvice({
    crop: findCropProfile(plot.cropName),
    soilType: plot.soilType,
    irrigationMethod: plot.irrigationMethod,
    areaAcres: plot.areaInAcres,
    currentMoisture: plot.soilMoisture,
    temperatureC: conditions.temperatureC ?? 30,
    humidityPercent: conditions.humidity ?? 52,
    forecastRainfallMm: conditions.forecastRainfallMm ?? 0,
    tankAvailableLiters: Math.round((farm.waterTankCapacityLiters * farm.currentTankLevelPercent) / 100),
    stage: plot.growthStage,
  });
}

export async function forecastRainfallMm(farmId: string): Promise<number> {
  const record = await WeatherRecord.findOne({ farmId }).sort({ recordedAt: -1 }).lean();
  const fresh = record && Date.now() - new Date(record.recordedAt).getTime() < 24 * 3600 * 1000;
  if (!fresh) return 0;
  const days = (record.forecast ?? []).slice(0, 2) as Array<{ rainfallMm?: number }>;
  return Number(days.reduce((s, d) => s + (d.rainfallMm ?? 0), 0).toFixed(1));
}
