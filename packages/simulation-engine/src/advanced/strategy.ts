import { IRRIGATION_EFFICIENCY, type IrrigationMethod, type PlantingSeason } from '@farmtwin/shared-types';
import { findCropProfile, getCropRegistry } from '../crops';
import { createSeededRng } from '../index';
import { bound, cropCostPerAcre, familyOf, M2_PER_ACRE, r1 } from './common';

/* ───── Optimisation by grid search ───── */
export const OBJECTIVES = ['profit', 'yield', 'water', 'expense', 'environment', 'balanced'] as const;
export type Objective = (typeof OBJECTIVES)[number];

export interface OptimiseInput {
  landAcres: number; waterLiters: number; budgetInr: number; labourPersonDays: number; season: PlantingSeason;
  irrigationMethod: IrrigationMethod; crops?: string[]; objective: Objective;
}

export const OPTIMISE_ASSUMPTIONS = [
  'Searches up to three crops in quarter-of-land steps; unused land is left fallow.',
  'Yield and costs are crop-profile baselines; water is crop requirement divided by irrigation efficiency.',
  'Person-days per acre are estimated from labour cost at ₹400 a day.',
  'Environmental impact counts fertilizer (kg CO2e) and pumping energy.',
];

export function optimiseFarm(input: OptimiseInput) {
  const eff = IRRIGATION_EFFICIENCY[input.irrigationMethod];
  const pool = getCropRegistry()
    .filter((c) => (input.crops?.length ? input.crops.includes(c.name) : c.seasons.includes(input.season) || c.seasons.includes('annual')))
    .slice(0, 14);
  const per = pool.map((c) => {
    const water = (c.waterRequirementMm * M2_PER_ACRE) / Math.max(eff, 0.35);
    const cost = cropCostPerAcre(c.name);
    const fertiliserKg = (c.nutrientTarget.n + c.nutrientTarget.p + c.nutrientTarget.k) * 0.4047;
    return {
      name: c.name, family: familyOf(c.name), water, cost, yield: c.baselineYieldKgPerAcre,
      profit: c.baselineYieldKgPerAcre * c.defaultPricePerKgInr - cost,
      labour: c.estimatedLabourCostPerAcreInr / 400,
      co2: fertiliserKg * 2.5 + (water / 1000) * 0.45 * 0.72,
    };
  });
  type Plan = { allocation: Array<{ cropName: string; acres: number }>; usedAcres: number; profit: number; yieldKg: number; waterLiters: number; expenseInr: number; labourDays: number; co2Kg: number };
  const plans: Plan[] = [];
  let evaluated = 0;
  const consider = (picks: Array<[number, number]>) => {
    evaluated++;
    const t = { profit: 0, yieldKg: 0, waterLiters: 0, expenseInr: 0, labourDays: 0, co2Kg: 0, usedAcres: 0 };
    for (const [i, share] of picks) {
      const acres = (input.landAcres * share) / 4;
      const p = per[i];
      t.usedAcres += acres;
      t.profit += p.profit * acres; t.yieldKg += p.yield * acres; t.waterLiters += p.water * acres;
      t.expenseInr += p.cost * acres; t.labourDays += p.labour * acres; t.co2Kg += p.co2 * acres;
    }
    if (t.waterLiters > input.waterLiters || t.expenseInr > input.budgetInr || t.labourDays > input.labourPersonDays) return;
    plans.push({ allocation: picks.map(([i, share]) => ({ cropName: per[i].name, acres: Number(((input.landAcres * share) / 4).toFixed(2)) })), ...t });
  };
  const n = per.length;
  for (let a = 0; a < n; a++) {
    for (let sa = 1; sa <= 4; sa++) {
      consider([[a, sa]]);
      for (let b = a + 1; b < n; b++) {
        for (let sb = 1; sa + sb <= 4; sb++) {
          consider([[a, sa], [b, sb]]);
          for (let c = b + 1; c < n; c++) for (let sc = 1; sa + sb + sc <= 4; sc++) consider([[a, sa], [b, sb], [c, sc]]);
        }
      }
    }
  }
  const max = (k: keyof Omit<Plan, 'allocation'>) => Math.max(1, ...plans.map((p) => Math.abs(p[k])));
  const scale = { profit: max('profit'), yieldKg: max('yieldKg'), waterLiters: max('waterLiters'), expenseInr: max('expenseInr'), co2Kg: max('co2Kg'), usedAcres: input.landAcres };
  const score = (p: Plan) => {
    const profit = p.profit / scale.profit;
    const used = p.usedAcres / scale.usedAcres;
    // "Less is better" goals still reward using the land, otherwise the answer is to farm nothing.
    switch (input.objective) {
      case 'profit': return profit;
      case 'yield': return p.yieldKg / scale.yieldKg;
      case 'water': return used + profit * 0.2 - p.waterLiters / scale.waterLiters;
      case 'expense': return used + profit * 0.2 - p.expenseInr / scale.expenseInr;
      case 'environment': return used + profit * 0.2 - p.co2Kg / scale.co2Kg;
      default: return profit - 0.4 * (p.waterLiters / scale.waterLiters) - 0.3 * (p.co2Kg / scale.co2Kg);
    }
  };
  const ranked = plans.map((p) => ({ plan: p, score: score(p) })).sort((a, b) => b.score - a.score);
  // Keep strategies with different crop mixes so the choices are real alternatives.
  const seen = new Set<string>();
  const strategies = [];
  for (const { plan, score: s } of ranked) {
    const key = plan.allocation.map((x) => x.cropName).sort().join('+');
    if (seen.has(key)) continue;
    seen.add(key);
    strategies.push({
      allocation: plan.allocation, score: Number(s.toFixed(3)), usedAcres: r1(plan.usedAcres), profit: Math.round(plan.profit), yieldKg: Math.round(plan.yieldKg),
      waterLiters: Math.round(plan.waterLiters), expenseInr: Math.round(plan.expenseInr), labourDays: Math.ceil(plan.labourDays), co2Kg: Math.round(plan.co2Kg),
    });
    if (strategies.length === 6) break;
  }
  return { evaluated, feasible: plans.length, strategies, assumptions: OPTIMISE_ASSUMPTIONS };
}

/* ───── Tournament ───── */
export interface Contender { name: string; cropName: string; irrigationMethod: IrrigationMethod; irrigationThreshold: number }

export function weatherSeries(seed: string, days: number, baseTemp = 31) {
  const rng = createSeededRng(seed);
  return Array.from({ length: days }, () => {
    const rain = rng() < 0.18 ? r1(rng() * 30) : 0;
    return { temperatureC: r1(baseTemp + (rng() - 0.5) * 8 - (rain ? 3 : 0)), rainfallMm: rain };
  });
}

export function runTournament(contenders: Contender[], cfg: { seed: string; days: number; areaAcres: number; objective: Objective; startMoisture?: number }) {
  const weather = weatherSeries(cfg.seed, cfg.days);
  const results = contenders.map((c) => {
    const crop = findCropProfile(c.cropName);
    const eff = IRRIGATION_EFFICIENCY[c.irrigationMethod];
    let moisture = cfg.startMoisture ?? 50;
    let stressSum = 0;
    let water = 0;
    const series = weather.map((day, i) => {
      moisture -= Math.max(0.8, (day.temperatureC - 15) * 0.14);
      moisture += day.rainfallMm * 0.9;
      if (moisture < c.irrigationThreshold) {
        const gain = Math.min(14, crop.moistureOptimalMax - moisture);
        moisture += gain;
        water += ((gain / 1.45) * cfg.areaAcres * M2_PER_ACRE) / Math.max(eff, 0.35);
      }
      moisture = bound(moisture, 0, 100);
      const stress = bound((crop.moistureOptimalMin - moisture) / 25 + (moisture - crop.moistureOptimalMax) / 30 + Math.max(0, day.temperatureC - crop.tempOptimalMax) / 20, 0, 1);
      stressSum += stress;
      return { day: i + 1, moisture: r1(moisture) };
    });
    const stress = stressSum / cfg.days;
    const yieldKg = Math.round(crop.baselineYieldKgPerAcre * cfg.areaAcres * (1 - stress * 0.6));
    const methodCost = { drip: 3000, sprinkler: 1800, flood: 300, manual: 900 }[c.irrigationMethod];
    const expense = Math.round((cropCostPerAcre(crop.name) + methodCost) * cfg.areaAcres + (water / 1000) * 4);
    const profit = Math.round(yieldKg * crop.defaultPricePerKgInr - expense);
    const sustainability = Math.round(bound(100 - stress * 40 - (water / (cfg.areaAcres * M2_PER_ACRE * cfg.days)) * 6 - (1 - eff) * 30, 0, 100));
    return { ...c, yieldKg, waterLiters: Math.round(water), expense, profit, stress: Math.round(stress * 100), sustainability, series };
  });
  const max = (k: 'profit' | 'yieldKg' | 'waterLiters' | 'expense') => Math.max(1, ...results.map((x) => Math.abs(x[k])));
  const weights: Record<Objective, Partial<Record<'profit' | 'yield' | 'water' | 'expense' | 'sustainability', number>>> = {
    profit: { profit: 1 }, yield: { yield: 1 }, water: { water: 1 }, expense: { expense: 1 }, environment: { sustainability: 1 },
    balanced: { profit: 0.4, yield: 0.2, water: 0.2, sustainability: 0.2 },
  };
  return results
    .map((x) => {
      const parts = {
        profit: bound(x.profit / max('profit'), -1, 1), yield: x.yieldKg / max('yieldKg'), water: 1 - x.waterLiters / max('waterLiters'),
        expense: 1 - x.expense / max('expense'), sustainability: x.sustainability / 100,
      };
      const used = Object.entries(weights[cfg.objective]) as Array<[keyof typeof parts, number]>;
      const score = Math.round(used.reduce((s, [k, w]) => s + parts[k] * w, 0) * 100);
      const explanation = used.map(([k, w]) => `${k} ${Math.round(parts[k] * 100)} × ${w}`).join(' + ');
      return { ...x, score, explanation: `Score ${score} = ${explanation} (each measure relative to the best contender).` };
    })
    .sort((a, b) => b.score - a.score)
    .map((x, i) => ({ rank: i + 1, ...x }));
}

/* ───── Drones ───── */
/** Back-and-forth survey lines over a rectangle, in metres. */
export function planDroneMission(cfg: { areaAcres: number; swathM: number; speedMs: number; batteryPercent: number; batteryMinutes: number }) {
  const side = Math.sqrt(cfg.areaAcres * M2_PER_ACRE);
  const lines = Math.max(1, Math.ceil(side / cfg.swathM));
  const waypoints: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < lines; i++) {
    const x = Math.min(side, cfg.swathM * (i + 0.5));
    const ends = i % 2 ? [side, 0] : [0, side];
    waypoints.push({ x: r1(x), y: r1(ends[0]) }, { x: r1(x), y: r1(ends[1]) });
  }
  let distance = 0;
  for (let i = 1; i < waypoints.length; i++) distance += Math.hypot(waypoints[i].x - waypoints[i - 1].x, waypoints[i].y - waypoints[i - 1].y);
  const durationSeconds = Math.round(distance / cfg.speedMs + 40);
  const batteryUse = r1((durationSeconds / 60 / cfg.batteryMinutes) * 100);
  return { sideM: r1(side), waypoints, distanceM: Math.round(distance), durationSeconds, batteryUsePercent: batteryUse, feasible: batteryUse <= cfg.batteryPercent - 10 };
}
