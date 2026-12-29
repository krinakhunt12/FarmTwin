/** Calculations for farm operations. All coefficients are illustrative planning defaults. */

const DAY = 86_400_000;
const round = (v: number, d = 2) => Number(v.toFixed(d));

export function straightLineDepreciation(cost: number, salvage: number, usefulLifeYears: number, purchaseDate: Date, at = new Date()) {
  const annual = usefulLifeYears > 0 ? Math.max(0, cost - salvage) / usefulLifeYears : 0;
  const years = Math.max(0, (at.getTime() - purchaseDate.getTime()) / (365.25 * DAY));
  const accumulated = Math.min(Math.max(0, cost - salvage), annual * years);
  return { annual: round(annual), accumulated: round(accumulated), bookValue: round(cost - accumulated) };
}

export function serviceStatus(lastServiceDate: Date | undefined, intervalDays: number | undefined, at = new Date()) {
  if (!lastServiceDate || !intervalDays) return { nextDue: null, daysLeft: null, overdue: false };
  const nextDue = new Date(lastServiceDate.getTime() + intervalDays * DAY);
  const daysLeft = Math.ceil((nextDue.getTime() - at.getTime()) / DAY);
  return { nextDue, daysLeft, overdue: daysLeft < 0 };
}

export function nextOccurrence(from: Date, recurrence: 'daily' | 'weekly' | 'monthly'): Date {
  const next = new Date(from);
  if (recurrence === 'daily') next.setUTCDate(next.getUTCDate() + 1);
  else if (recurrence === 'weekly') next.setUTCDate(next.getUTCDate() + 7);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

export interface Batch { batchNo: string; quantity: number; expiryDate?: Date | null; unitCost: number }

/** Removes stock first-expiry-first-out. Returns null when there is not enough. */
export function consumeBatches(batches: Batch[], quantity: number) {
  const total = batches.reduce((s, b) => s + b.quantity, 0);
  if (quantity > total + 1e-9) return null;
  const order = [...batches].sort((a, b) => (a.expiryDate?.getTime() ?? Infinity) - (b.expiryDate?.getTime() ?? Infinity));
  let left = quantity;
  let value = 0;
  const remaining: Batch[] = [];
  for (const batch of order) {
    const used = Math.min(batch.quantity, left);
    left -= used;
    value += used * batch.unitCost;
    const rest = round(batch.quantity - used, 3);
    if (rest > 0) remaining.push({ batchNo: batch.batchNo, expiryDate: batch.expiryDate, unitCost: batch.unitCost, quantity: rest });
  }
  return { batches: remaining, value: round(value) };
}

export interface ReservoirState {
  capacityLiters: number;
  levelLiters: number;
  surfaceAreaM2: number;
  catchmentAreaM2: number;
  runoffCoefficient: number;
  leakageLitersPerDay: number;
  rechargeLitersPerDay: number;
}

/** New level = previous + inflow − outflow − losses, never below zero; excess spills. */
export function waterBalanceStep(r: ReservoirState, day: { rainfallMm: number; demandLiters: number; temperatureC: number }) {
  // 1 mm of rain on 1 m² is 1 litre.
  const inflow = day.rainfallMm * (r.catchmentAreaM2 * r.runoffCoefficient + r.surfaceAreaM2) + r.rechargeLitersPerDay;
  const evapMm = Math.max(0, 0.22 * (day.temperatureC - 5)) * (day.rainfallMm > 2 ? 0.4 : 1);
  const afterInflow = r.levelLiters + inflow;
  const evaporation = Math.min(afterInflow, evapMm * r.surfaceAreaM2);
  const leakage = Math.min(afterInflow - evaporation, r.leakageLitersPerDay);
  const available = afterInflow - evaporation - leakage;
  const outflow = Math.min(available, day.demandLiters);
  const unclamped = available - outflow;
  const overflow = Math.max(0, unclamped - r.capacityLiters);
  return {
    level: round(unclamped - overflow, 1),
    inflow: round(inflow, 1),
    outflow: round(outflow, 1),
    evaporation: round(evaporation, 1),
    leakage: round(leakage, 1),
    overflow: round(overflow, 1),
    shortfall: round(day.demandLiters - outflow, 1),
  };
}

export function forecastReservoir(r: ReservoirState, days: number, demandLiters: number, rainfallMmByDay: number[] = [], temperatureC = 32) {
  let level = r.levelLiters;
  const series = [];
  for (let i = 0; i < days; i++) {
    const step = waterBalanceStep({ ...r, levelLiters: level }, { rainfallMm: rainfallMmByDay[i] ?? 0, demandLiters, temperatureC });
    level = step.level;
    series.push({ day: i + 1, ...step });
  }
  const short = series.find((s) => s.shortfall > 0);
  return { series, shortageInDays: short?.day ?? null };
}

/** Person-days per acre for hand harvest, by crop. Illustrative. */
const HARVEST_LABOUR: Record<string, number> = {
  Wheat: 6, Rice: 10, Cotton: 18, Groundnut: 12, Maize: 8, Sugarcane: 30, Potato: 16, Tomato: 24, Onion: 20,
  Bajra: 7, Castor: 9, Cumin: 10, Soybean: 7, Chilli: 26,
};
const MACHINERY: Record<string, string> = {
  Wheat: 'Combine harvester', Rice: 'Combine harvester', Maize: 'Maize sheller', Soybean: 'Thresher', Bajra: 'Thresher',
  Groundnut: 'Groundnut digger', Potato: 'Potato digger', Sugarcane: 'Cane loader', Castor: 'Thresher', Cumin: 'Thresher',
};

export function harvestPlan(input: {
  cropName: string; areaAcres: number; growthPercent: number; soilMoisture: number; expectedYieldKg: number;
  forecastRainMm: number;
}) {
  const reasons: string[] = [];
  let readiness = Math.min(100, input.growthPercent);
  if (input.growthPercent < 90) reasons.push(`Crop is ${input.growthPercent.toFixed(0)}% developed.`);
  if (input.soilMoisture > 65) { readiness -= 10; reasons.push('Wet soil makes field access harder.'); }
  if (input.forecastRainMm > 10) { readiness -= 15; reasons.push(`${input.forecastRainMm} mm rain forecast in the next days.`); }
  return {
    readinessScore: Math.max(0, Math.round(readiness)),
    reasons,
    labourPersonDays: Math.ceil((HARVEST_LABOUR[input.cropName] ?? 10) * input.areaAcres),
    machinery: MACHINERY[input.cropName] ?? 'Hand tools',
    storageBags50kg: Math.ceil(input.expectedYieldKg / 50),
    transportTrips3t: Math.ceil(input.expectedYieldKg / 3000),
  };
}

/** Error metrics over estimate/actual pairs. Returns null rather than inventing a score when there is no data. */
export function accuracyMetrics(pairs: Array<{ estimated: number; actual: number }>) {
  const n = pairs.length;
  if (!n) return null;
  const errors = pairs.map((p) => p.estimated - p.actual);
  const mae = errors.reduce((s, e) => s + Math.abs(e), 0) / n;
  const rmse = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / n);
  const withActual = pairs.filter((p) => p.actual > 0);
  const mape = withActual.length ? (withActual.reduce((s, p) => s + Math.abs(p.estimated - p.actual) / p.actual, 0) / withActual.length) * 100 : null;
  return { n, mae: round(mae), rmse: round(rmse), mape: mape === null ? null : round(mape, 1), bias: round(errors.reduce((s, e) => s + e, 0) / n) };
}
