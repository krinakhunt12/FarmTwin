import { findCropProfile, getCropRegistry } from '../crops';
import { bound, cropCostPerAcre, familyOf, r1 } from './common';

/* ───── Rotation ───── */
export const ROTATION_ASSUMPTIONS = [
  'Soil nitrogen is an index in kg/ha. A crop removes 60% of its nitrogen target; fertilizer returns 45%.',
  'Legumes add 60 kg/ha of nitrogen. A fallow season adds 15 kg/ha.',
  'Each back-to-back repeat of a crop family cuts yield 10%, up to 30% (pest and disease carry-over).',
  'A non-legume following a legume gains 5% yield.',
  'Yield falls up to 25% when the nitrogen index is below 100 kg/ha.',
];

export interface RotationSlot { year: number; season: 'kharif' | 'rabi' | 'zaid'; cropName: string }

export function evaluateRotation(slots: RotationSlot[], areaAcres: number, startNitrogen = 200) {
  const order = { kharif: 0, rabi: 1, zaid: 2 };
  let nitrogen = startNitrogen;
  let previous: string | null = null;
  let repeats = 0;
  const rows = [...slots].sort((a, b) => a.year - b.year || order[a.season] - order[b.season]).map((slot) => {
    if (slot.cropName === 'Fallow') {
      nitrogen = Math.min(320, nitrogen + 15);
      previous = null;
      repeats = 0;
      return { ...slot, yieldKg: 0, expense: 0, revenue: 0, profit: 0, nitrogenAfter: r1(nitrogen), warnings: [] as string[] };
    }
    const crop = findCropProfile(slot.cropName);
    const family = familyOf(crop.name);
    repeats = previous === family ? repeats + 1 : 0;
    const warnings: string[] = [];
    let factor = 1 - Math.min(0.3, repeats * 0.1);
    if (repeats) warnings.push(`${family} follows ${family}: pest and disease carry-over`);
    if (previous === 'legume' && family !== 'legume') factor *= 1.05;
    if (nitrogen < 100) {
      factor *= 1 - 0.25 * (1 - nitrogen / 100);
      warnings.push('Soil nitrogen is low');
    }
    if (!crop.seasons.includes(slot.season) && !crop.seasons.includes('annual')) {
      factor *= 0.7;
      warnings.push(`${crop.name} is not usually grown in ${slot.season}`);
    }
    nitrogen = bound(nitrogen - crop.nutrientTarget.n * 0.15 + (family === 'legume' ? 60 : 0), 0, 320);
    previous = family;
    const yieldKg = Math.round(crop.baselineYieldKgPerAcre * areaAcres * factor);
    const expense = Math.round(cropCostPerAcre(crop.name) * areaAcres);
    const revenue = Math.round(yieldKg * crop.defaultPricePerKgInr);
    return { ...slot, yieldKg, expense, revenue, profit: revenue - expense, nitrogenAfter: r1(nitrogen), warnings };
  });
  const years = [...new Set(rows.map((x) => x.year))].map((year) => {
    const of = rows.filter((x) => x.year === year);
    return { year, expense: of.reduce((s, x) => s + x.expense, 0), profit: of.reduce((s, x) => s + x.profit, 0) };
  });
  return { rows, years, totalProfit: rows.reduce((s, x) => s + x.profit, 0), totalExpense: rows.reduce((s, x) => s + x.expense, 0), endNitrogen: r1(nitrogen) };
}

export function recommendNextCrop(season: RotationSlot['season'], previousCrop: string | null) {
  const previous = previousCrop && previousCrop !== 'Fallow' ? familyOf(previousCrop) : null;
  return getCropRegistry()
    .filter((c) => c.seasons.includes(season) && familyOf(c.name) !== previous)
    .map((c) => ({
      cropName: c.name,
      score: (familyOf(c.name) === 'legume' && previous !== 'legume' ? 30 : 0) - c.nutrientTarget.n * 0.1 - c.waterRequirementMm * 0.02,
      reason: familyOf(c.name) === 'legume' ? 'Legume: rebuilds soil nitrogen' : `Different family from the previous crop (${previous ?? 'none'})`,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

/* ───── Intercropping ───── */
const HEIGHT_M: Record<string, number> = {
  Sugarcane: 3, Castor: 2.2, Maize: 2.1, Bajra: 1.9, Cotton: 1.4, Rice: 1, Wheat: 0.95, Chilli: 0.8, Tomato: 0.9, Soybean: 0.7, Potato: 0.6, Onion: 0.45, Groundnut: 0.4, Cumin: 0.35,
};

export interface IntercropPart { cropName: string; percent: number; rowSpacingCm: number; plantSpacingCm: number }

export function simulateIntercrop(areaAcres: number, parts: IntercropPart[]) {
  const total = parts.reduce((s, p) => s + p.percent, 0);
  if (total > 100.0001) throw new RangeError('Crop allocation exceeds the plot area');
  const rows = parts.map((part) => {
    const crop = findCropProfile(part.cropName);
    const area = (areaAcres * part.percent) / 100;
    const others = parts.filter((p) => p !== part);
    // Shade from taller companions, weighted by how much of the plot they occupy.
    const shade = others.reduce((s, o) => s + bound(((HEIGHT_M[o.cropName] ?? 1) - (HEIGHT_M[part.cropName] ?? 1)) * 0.1, 0, 0.2) * (o.percent / 100), 0);
    const sameFamily = others.some((o) => familyOf(o.cropName) === familyOf(part.cropName));
    // Tighter than 30 × 15 cm crowds roots.
    const crowding = bound(1 - (part.rowSpacingCm * part.plantSpacingCm) / 450, 0, 0.3);
    const nutrient = (sameFamily ? 0.08 : 0) + crowding * 0.5;
    const bonus = familyOf(part.cropName) !== 'legume' && others.some((o) => familyOf(o.cropName) === 'legume') ? 0.08 : 0;
    // Edge-row advantage: mixed canopies use light and soil more fully than a sole crop.
    const complement = others.length && !sameFamily ? 0.12 * (1 - part.percent / 100) : 0;
    const factor = bound(1 - shade - nutrient + bonus + complement, 0.3, 1.3);
    const yieldKg = Math.round(crop.baselineYieldKgPerAcre * area * factor);
    const expense = Math.round(cropCostPerAcre(crop.name) * area);
    return {
      ...part, areaAcres: Number(area.toFixed(2)), yieldKg, expense, revenue: Math.round(yieldKg * crop.defaultPricePerKgInr),
      shadePenaltyPercent: Math.round(shade * 100), competitionPenaltyPercent: Math.round(nutrient * 100), benefitPercent: Math.round((bonus + complement) * 100),
      waterLiters: Math.round(crop.waterRequirementMm * area * 4046.86),
      landEquivalent: factor * (part.percent / 100),
    };
  });
  const sum = (k: 'yieldKg' | 'expense' | 'revenue' | 'waterLiters' | 'landEquivalent') => rows.reduce((s, x) => s + x[k], 0);
  const sole = parts.map((p) => {
    const crop = findCropProfile(p.cropName);
    const expense = cropCostPerAcre(crop.name) * areaAcres;
    return { cropName: crop.name, profit: Math.round(crop.baselineYieldKgPerAcre * areaAcres * crop.defaultPricePerKgInr - expense) };
  });
  return {
    rows, yieldKg: sum('yieldKg'), expense: sum('expense'), revenue: sum('revenue'), profit: sum('revenue') - sum('expense'),
    // Shared irrigation saves a little over separate schedules.
    waterLiters: Math.round(sum('waterLiters') * (parts.length > 1 ? 0.95 : 1)),
    landEquivalentRatio: Number(sum('landEquivalent').toFixed(2)), sole, unusedPercent: r1(100 - total),
  };
}
