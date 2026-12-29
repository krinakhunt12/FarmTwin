/** One authorised snapshot of a farm, shared by risk scoring, agents, workflows and the assistant. */
import { findCropProfile, serviceStatus, type RiskInput } from '@farmtwin/simulation-engine';
import { Budget, Expense, FarmPlot, IrrigationSchedule, SensorReading, WeatherRecord, type Farm } from '../models';
import { Equipment, InventoryItem, WaterReservoir } from '../modules/operations';
import type { Doc } from '../modules/core';

type FarmDoc = InstanceType<typeof Farm>;

export async function gatherFacts(farm: FarmDoc, prices: RiskInput['prices'] = []) {
  const farmId = farm._id;
  const [plots, latest, weather, budget, equipment, reservoirs, lowStock, schedules] = await Promise.all([
    FarmPlot.find({ farmId }).sort({ createdAt: 1 }),
    SensorReading.findOne({ farmId }).sort({ timestamp: -1 }),
    WeatherRecord.findOne({ farmId }).sort({ recordedAt: -1 }).lean(),
    Budget.findOne({ farmId }).sort({ createdAt: -1 }),
    Equipment.find({ farmId, status: { $ne: 'retired' } }) as Promise<Doc[]>,
    WaterReservoir.find({ farmId }) as Promise<Doc[]>,
    InventoryItem.find({ farmId, reorderLevel: { $gt: 0 }, $expr: { $lte: ['$quantity', '$reorderLevel'] } }) as Promise<Doc[]>,
    IrrigationSchedule.find({ farmId, status: 'scheduled' }).sort({ scheduledAt: 1 }).limit(20),
  ]);
  const period = budget ? { date: { $gte: budget.startDate, $lte: budget.endDate } } : {};
  const spentAgg = await Expense.aggregate([{ $match: { farmId, ...period } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
  const forecast = (weather?.forecast ?? []) as Array<{ tempMaxC?: number; rainfallMm?: number }>;
  const next = forecast.slice(0, 3);
  // 1 mm over 1 m² is one litre, spread over the crop's season.
  const dailyWaterNeedLiters = plots.reduce((s, p) => {
    const crop = findCropProfile(p.cropName);
    return s + (crop.waterRequirementMm * p.areaInAcres * 4046.86) / crop.growthDurationDays;
  }, 0);
  const overdue = equipment.filter((e) => e.serviceIntervalDays && serviceStatus(e.lastServiceDate ?? e.purchaseDate, e.serviceIntervalDays).overdue);

  const risk: RiskInput = {
    plots: plots.map((p) => ({ name: p.name, cropName: p.cropName, soilMoisture: p.soilMoisture, stressScore: p.stressScore, soilPh: p.soilPh, nitrogen: p.nitrogen })),
    maxTempC: next.length ? Math.max(...next.map((d) => d.tempMaxC ?? 0)) : latest?.airTemperature ?? null,
    forecastRainMm: Math.round(next.reduce((s, d) => s + (d.rainfallMm ?? 0), 0) * 10) / 10,
    humidity: latest?.humidity ?? weather?.humidityPercent ?? null,
    storedWaterLiters: Math.round((farm.waterTankCapacityLiters * farm.currentTankLevelPercent) / 100 + reservoirs.reduce((s, r) => s + r.levelLiters, 0)),
    dailyWaterNeedLiters: Math.round(dailyWaterNeedLiters),
    budgetInr: budget?.limitAmount ?? 0,
    spentInr: spentAgg[0]?.total ?? 0,
    overdueEquipment: overdue.map((e) => e.name as string),
    prices,
  };
  return { farm, plots, latest, weather, forecast, budget, equipment, reservoirs, lowStock, schedules, risk };
}
export type FarmFacts = Awaited<ReturnType<typeof gatherFacts>>;
