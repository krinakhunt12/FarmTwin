import { estimateYield, findCropProfile } from '@farmtwin/simulation-engine';
import {
  CropCycle, Expense, Farm, FarmPlot, IrrigationLog, IrrigationSchedule, Notification, Recommendation,
  SensorReading, WeatherRecord,
} from '../models';
import { farmScope } from '../utils/query';
import type { AccessTokenPayload } from '../utils/tokens';

/** Totals cover every accessible farm; time-series widgets follow the selected one. */
export async function buildDashboard(user: AccessTokenPayload, selectedFarmId?: string) {
  const farms = await Farm.find(farmScope(user));
  const farmIds = farms.map((f) => f._id);
  const focus = farms.find((f) => f._id.toString() === selectedFarmId) ?? farms[0];
  const focusId = focus?._id;

  const [plots, expenses, activeAlerts, nextIrrigation, readings, recs, cycles, logs, weather] = await Promise.all([
    FarmPlot.find({ farmId: { $in: farmIds } }),
    Expense.find({ farmId: { $in: farmIds } }).sort({ date: -1 }),
    Notification.countDocuments({ userId: user.sub, isRead: false }),
    IrrigationSchedule.findOne({ farmId: { $in: farmIds }, status: 'scheduled', scheduledAt: { $gte: new Date() } })
      .sort({ scheduledAt: 1 }),
    focusId ? SensorReading.find({ farmId: focusId }).sort({ timestamp: -1 }).limit(30) : [],
    Recommendation.find({ farmId: { $in: farmIds }, status: 'active' }).sort({ createdAt: -1 }).limit(6),
    CropCycle.find({ farmId: { $in: farmIds }, status: 'active' }).sort({ expectedHarvestAt: 1 }).limit(8),
    IrrigationLog.find({ farmId: { $in: farmIds } }).sort({ executedAt: -1 }).limit(200),
    focusId ? WeatherRecord.findOne({ farmId: focusId }).sort({ recordedAt: -1 }) : null,
  ]);

  const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((s, i) => s + (pick(i) || 0), 0);
  const priceFor = (farmId: string, cropName: string) =>
    farms.find((f) => f._id.toString() === farmId)?.priceOverrides?.get(cropName)
    ?? findCropProfile(cropName).defaultPricePerKgInr;

  const revenue = sum(plots, (p) => p.estimatedYieldKg * priceFor(p.farmId.toString(), p.cropName));
  const totalExpenses = sum(expenses, (e) => e.amount);
  const avgStress = plots.length ? sum(plots, (p) => p.stressScore) / plots.length : 0;

  const byCategory = new Map<string, number>();
  expenses.forEach((e) => byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount));
  const waterByDay = new Map<string, number>();
  [...logs].reverse().forEach((l) => {
    const day = l.executedAt.toISOString().slice(0, 10);
    waterByDay.set(day, (waterByDay.get(day) ?? 0) + l.volumeLiters);
  });

  const plotName = new Map(plots.map((p) => [p._id.toString(), p.name]));
  const farmName = new Map(farms.map((f) => [f._id.toString(), f.name]));
  const activities = [
    ...logs.slice(0, 6).map((l) => ({
      at: l.executedAt.toISOString(),
      text: `${l.source} irrigation of ${plotName.get(l.plotId.toString()) ?? 'a plot'}: ${l.volumeLiters.toLocaleString('en-IN')} L`,
    })),
    ...expenses.slice(0, 6).map((e) => ({
      at: e.date.toISOString(),
      text: `Expense: ${e.description} (₹${e.amount.toLocaleString('en-IN')}) · ${farmName.get(e.farmId.toString()) ?? 'farm'}`,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

  return {
    selectedFarm: focus ? { id: focus._id.toString(), name: focus.name } : null,
    totalFarms: farms.length,
    totalAreaAcres: Number(sum(farms, (f) => f.areaInAcres).toFixed(2)),
    totalCultivatedAcres: Number(sum(plots, (p) => p.areaInAcres).toFixed(2)),
    activeCrops: Array.from(new Set(plots.map((p) => p.cropName))),
    activeCropsCount: new Set(plots.map((p) => p.cropName)).size,
    soilHealthScore: plots.length ? Math.round(Math.max(0, 100 - avgStress)) : 0,
    avgSoilMoisture: plots.length ? Number((sum(plots, (p) => p.soilMoisture) / plots.length).toFixed(1)) : 0,
    currentTemperature: readings[0]?.airTemperature ?? weather?.temperatureC ?? null,
    totalEstimatedYieldKg: Math.round(sum(plots, (p) => p.estimatedYieldKg)),
    estimatedRevenueInr: Math.round(revenue),
    totalExpensesInr: Math.round(totalExpenses),
    estimatedProfitInr: Math.round(revenue - totalExpenses),
    activeAlerts,
    upcomingIrrigation: nextIrrigation,
    expenseByCategory: [...byCategory].map(([category, amount]) => ({ category, amount: Math.round(amount) })),
    waterByDay: [...waterByDay].slice(-14).map(([day, liters]) => ({ day, liters: Math.round(liters) })),
    trendReadings: [...readings].reverse().map((r) => ({
      time: r.timestamp.toISOString(), soilMoisture: r.soilMoisture, airTemperature: r.airTemperature,
      humidity: r.humidity, rainfall: r.rainfall, waterTankLevel: r.waterTankLevel,
    })),
    plotsSummary: plots.slice(0, 16).map((p) => ({
      id: p._id.toString(), farmId: p.farmId.toString(), name: p.name, cropName: p.cropName,
      areaInAcres: p.areaInAcres, growthPercent: p.growthPercent, growthStage: p.growthStage,
      soilMoisture: p.soilMoisture, healthStatus: p.healthStatus, estimatedYieldKg: p.estimatedYieldKg,
      gridX: p.gridX, gridY: p.gridY, gridW: p.gridW, gridH: p.gridH,
    })),
    yieldByPlot: plots.slice(0, 16).map((p) => {
      const r = estimateYield({
        crop: findCropProfile(p.cropName), areaAcres: p.areaInAcres, soilType: p.soilType,
        irrigationMethod: p.irrigationMethod, temperatureC: readings[0]?.airTemperature ?? 29,
        soilMoisture: p.soilMoisture, soilPh: p.soilPh, nitrogen: p.nitrogen, phosphorus: p.phosphorus,
        potassium: p.potassium, environmentalStress: p.stressScore,
      });
      return { name: p.name, worst: r.worstCaseYieldKg, expected: r.expectedYieldKg, best: r.bestCaseYieldKg };
    }),
    growthTimeline: cycles.map((c) => ({
      id: c._id.toString(), cropName: c.cropName, plotName: plotName.get(c.plotId.toString()) ?? '',
      growthPercent: c.growthPercent, expectedHarvestAt: c.expectedHarvestAt,
    })),
    weather: weather && {
      temperatureC: weather.temperatureC, humidityPercent: weather.humidityPercent,
      windSpeedKmh: weather.windSpeedKmh, rainProbabilityPercent: weather.rainProbabilityPercent,
      source: weather.source, recordedAt: weather.recordedAt,
    },
    activities,
    recommendations: recs,
  };
}
