import { findCropProfile } from '../crops';
import { bound, cropCostPerAcre } from './common';

export type Severity = 'low' | 'moderate' | 'high';
export interface Risk {
  category: 'weather' | 'water_shortage' | 'crop_stress' | 'pest_outbreak' | 'soil_health' | 'market_price' | 'budget' | 'equipment';
  score: number;
  severity: Severity;
  factors: string[];
  plots: string[];
  mitigation: string[];
}

export interface RiskInput {
  plots: Array<{ name: string; cropName: string; soilMoisture: number; stressScore: number; soilPh: number; nitrogen: number }>;
  maxTempC: number | null;
  forecastRainMm: number;
  humidity: number | null;
  storedWaterLiters: number;
  dailyWaterNeedLiters: number;
  budgetInr: number;
  spentInr: number;
  overdueEquipment: string[];
  prices: Array<{ cropName: string; latest: number; average: number }>;
}

export const RISK_ASSUMPTIONS = [
  'Scores are points from fixed rules, not calibrated probabilities.',
  '0–33 is low, 34–66 moderate, 67–100 high.',
  'Inputs are the twin’s recorded and simulated state; missing inputs add no points.',
];

const make = (category: Risk['category'], score: number, factors: string[], mitigation: string[], plots: string[] = []): Risk => {
  const s = Math.round(bound(score, 0, 100));
  return { category, score: s, severity: s >= 67 ? 'high' : s >= 34 ? 'moderate' : 'low', factors: factors.length ? factors : ['No rule triggered'], plots, mitigation: s ? mitigation : [] };
};

export function assessRisks(i: RiskInput): Risk[] {
  const where = (test: (p: RiskInput['plots'][number]) => boolean) => i.plots.filter(test);
  const share = (n: number) => (i.plots.length ? n / i.plots.length : 0);
  const names = (list: RiskInput['plots']) => list.map((p) => p.name);

  const hot = i.maxTempC !== null && i.maxTempC >= 38;
  const heavy = i.forecastRainMm >= 60;
  const weather = make('weather', (hot ? 45 + (i.maxTempC! - 38) * 8 : 0) + (heavy ? 40 + (i.forecastRainMm - 60) / 3 : 0),
    [...(hot ? [`Forecast maximum ${i.maxTempC}°C`] : []), ...(heavy ? [`${i.forecastRainMm} mm rain forecast`] : [])], ['Adjust irrigation timing', 'Clear drainage channels']);

  const daysLeft = i.dailyWaterNeedLiters > 0 ? i.storedWaterLiters / i.dailyWaterNeedLiters : null;
  const water = make('water_shortage', daysLeft === null ? 0 : (14 - daysLeft) * 7,
    daysLeft !== null && daysLeft < 14 ? [`Stored water covers about ${daysLeft.toFixed(1)} days of crop demand`] : [], ['Refill or recharge storage', 'Prioritise sensitive plots', 'Use drip where possible']);

  const stressed = where((p) => p.stressScore >= 40 || p.soilMoisture < findCropProfile(p.cropName).moistureOptimalMin);
  const stress = make('crop_stress', share(stressed.length) * 60 + Math.max(0, ...i.plots.map((p) => p.stressScore)) * 0.4 - 6,
    stressed.length ? [`${stressed.length} plot(s) dry or stressed`] : [], ['Inspect the listed plots', 'Check irrigation coverage'], names(stressed));

  const humid = i.humidity !== null && i.humidity >= 75;
  const pest = make('pest_outbreak', humid ? 35 + (i.humidity! - 75) * 2 + share(where((p) => p.stressScore >= 40).length) * 30 : 0,
    humid ? [`Humidity ${i.humidity}% favours fungal and bacterial disease`] : [], ['Scout fields twice a week', 'Ask an agriculture officer before treating']);

  const badSoil = where((p) => p.soilPh < 6 || p.soilPh > 7.8 || p.nitrogen < 60);
  const soil = make('soil_health', share(badSoil.length) * 75, badSoil.length ? [`${badSoil.length} plot(s) with pH or nitrogen out of range`] : [],
    ['Send a soil sample to a laboratory', 'Include a legume in the rotation'], names(badSoil));

  const fallen = i.prices.filter((p) => p.latest < p.average * 0.9);
  const market = make('market_price', Math.max(0, ...fallen.map((p) => (1 - p.latest / p.average) * 250)),
    fallen.map((p) => `${p.cropName} is ${Math.round((1 - p.latest / p.average) * 100)}% below its recorded average`), ['Compare markets', 'Consider storage if quality allows']);

  const used = i.budgetInr > 0 ? i.spentInr / i.budgetInr : 0;
  const budget = make('budget', (used - 0.6) * 170, used > 0.8 ? [`${Math.round(used * 100)}% of budget spent`] : [], ['Review upcoming purchases', 'Delay non-essential spending']);

  const equipment = make('equipment', i.overdueEquipment.length * 40, i.overdueEquipment.map((n) => `${n}: service overdue`), ['Schedule maintenance before peak use']);

  return [weather, water, stress, pest, soil, market, budget, equipment].sort((a, b) => b.score - a.score);
}

/* ───── Versions ───── */
export const PLOT_PARAMS = ['cropName', 'area', 'areaUnit', 'soilType', 'irrigationMethod', 'gridX', 'gridY', 'gridW', 'gridH'] as const;
export type PlotParams = { plotId: string; name: string } & Record<(typeof PLOT_PARAMS)[number], string | number>;

export interface Change { plotId: string; plotName: string; field: string; from: string | number | null; to: string | number | null }

export function diffPlots(from: PlotParams[], to: PlotParams[]): Change[] {
  const before = new Map(from.map((p) => [p.plotId, p]));
  const after = new Map(to.map((p) => [p.plotId, p]));
  const changes: Change[] = [];
  for (const [id, plot] of after) {
    const old = before.get(id);
    if (!old) { changes.push({ plotId: id, plotName: plot.name, field: 'plot', from: null, to: 'added' }); continue; }
    for (const field of PLOT_PARAMS) if (old[field] !== plot[field]) changes.push({ plotId: id, plotName: plot.name, field, from: old[field], to: plot[field] });
  }
  for (const [id, plot] of before) if (!after.has(id)) changes.push({ plotId: id, plotName: plot.name, field: 'plot', from: 'present', to: null });
  return changes;
}

/* ───── Configuration estimates (used to compare farm versions) ───── */
const METHOD_YIELD: Record<string, number> = { drip: 1.05, sprinkler: 1, flood: 0.93, manual: 0.9 };
const METHOD_EFFICIENCY: Record<string, number> = { drip: 0.9, sprinkler: 0.75, flood: 0.5, manual: 0.6 };

export function estimateConfiguration(plots: Array<{ cropName: string; areaAcres: number; irrigationMethod: string }>) {
  let yieldKg = 0, waterLiters = 0, expenseInr = 0, revenueInr = 0;
  for (const p of plots) {
    const crop = findCropProfile(p.cropName);
    const y = crop.baselineYieldKgPerAcre * p.areaAcres * (METHOD_YIELD[p.irrigationMethod] ?? 1);
    yieldKg += y;
    revenueInr += y * crop.defaultPricePerKgInr;
    waterLiters += (crop.waterRequirementMm * p.areaAcres * 4046.86) / (METHOD_EFFICIENCY[p.irrigationMethod] ?? 0.7);
    expenseInr += cropCostPerAcre(p.cropName) * p.areaAcres;
  }
  return {
    yieldKg: Math.round(yieldKg), waterLiters: Math.round(waterLiters), expenseInr: Math.round(expenseInr),
    revenueInr: Math.round(revenueInr), profitInr: Math.round(revenueInr - expenseInr),
  };
}

export function farmingSeason(date: Date): 'kharif' | 'rabi' | 'zaid' {
  const m = date.getMonth();
  return m >= 5 && m <= 9 ? 'kharif' : m >= 2 && m <= 4 ? 'zaid' : 'rabi';
}

/** Deterministic JSON with sorted keys, so equal records always produce the same digest. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
