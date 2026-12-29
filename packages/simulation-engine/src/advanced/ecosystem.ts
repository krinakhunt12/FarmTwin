/** Map geometry, price analysis and learning achievements. Pure functions. */
const R = 6_378_137;
const rad = (d: number) => (d * Math.PI) / 180;
export type LngLat = [number, number];

/** Spherical area of a closed ring of [longitude, latitude] points. */
export function ringAreaM2(ring: LngLat[]) {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    total += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((total * R * R) / 2);
}

export function lineLengthM(points: LngLat[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    const a = Math.sin(rad(y2 - y1) / 2) ** 2 + Math.cos(rad(y1)) * Math.cos(rad(y2)) * Math.sin(rad(x2 - x1) / 2) ** 2;
    total += 2 * R * Math.asin(Math.sqrt(a));
  }
  return total;
}

export interface PricePoint { market: string; date: string | Date; minPrice: number; maxPrice: number; modalPrice: number }

export function analysePrices(points: PricePoint[]) {
  if (!points.length) return null;
  const sorted = [...points].sort((a, b) => +new Date(a.date) - +new Date(b.date));
  const mean = (list: PricePoint[]) => Math.round(list.reduce((s, p) => s + p.modalPrice, 0) / list.length);
  const group = (key: (p: PricePoint) => string) => sorted.reduce((m, p) => m.set(key(p), [...(m.get(key(p)) ?? []), p]), new Map<string, PricePoint[]>());
  const half = Math.floor(sorted.length / 2);
  const change = sorted.length >= 4 ? Math.round((mean(sorted.slice(half)) / mean(sorted.slice(0, half)) - 1) * 1000) / 10 : null;
  return {
    count: sorted.length,
    min: Math.min(...sorted.map((p) => p.minPrice)),
    max: Math.max(...sorted.map((p) => p.maxPrice)),
    averageModal: mean(sorted),
    latest: sorted[sorted.length - 1],
    changePercent: change,
    trend: change === null ? 'not enough data' : change > 3 ? 'rising' : change < -3 ? 'falling' : 'steady',
    markets: [...group((p) => p.market)].map(([market, list]) => ({ market, average: mean(list), latest: list[list.length - 1].modalPrice, count: list.length })),
    months: [...group((p) => new Date(p.date).toISOString().slice(0, 7))].map(([month, list]) => ({ month, average: mean(list) })),
  };
}

export interface LearningStats {
  farmsWithPlots: number; irrigations: number; dripIrrigations: number; scheduledCompleted: number; rotationFamilies: number;
  disasterTypes: number; budgetsKept: number; carbonGoalsOnTrack: number;
}

export const ACHIEVEMENTS: Array<{ key: string; title: string; rule: string; target: number; value: (s: LearningStats) => number }> = [
  { key: 'first_farm', title: 'First Digital Farm', rule: 'Create a farm with at least one plot.', target: 1, value: (s) => s.farmsWithPlots },
  { key: 'water_expert', title: 'Water Conservation Expert', rule: 'Run 5 drip irrigation events.', target: 5, value: (s) => s.dripIrrigations },
  { key: 'sustainable', title: 'Sustainable Farmer', rule: 'Stay within a carbon goal that has recorded emissions.', target: 1, value: (s) => s.carbonGoalsOnTrack },
  { key: 'rotation_master', title: 'Crop Rotation Master', rule: 'Save a rotation plan using 3 crop families.', target: 3, value: (s) => s.rotationFamilies },
  { key: 'irrigation_planner', title: 'Smart Irrigation Planner', rule: 'Complete 3 scheduled irrigations.', target: 3, value: (s) => s.scheduledCompleted },
  { key: 'budget_champion', title: 'Budget Champion', rule: 'Record spending in a budget and stay within its limit.', target: 1, value: (s) => s.budgetsKept },
  { key: 'climate_expert', title: 'Climate Resilience Expert', rule: 'Simulate 3 different disaster types.', target: 3, value: (s) => s.disasterTypes },
];

export const QUIZ = [
  { id: 'q1', question: 'Which irrigation method usually loses the least water?', options: ['Flood', 'Drip', 'Sprinkler'], answer: 1, why: 'Drip delivers water near the roots, so less evaporates or runs off.' },
  { id: 'q2', question: 'Why include a legume in a crop rotation?', options: ['It needs no water', 'Its root bacteria can fix nitrogen', 'It removes all pests'], answer: 1, why: 'Rhizobium bacteria in legume root nodules fix atmospheric nitrogen.' },
  { id: 'q3', question: 'What does a soil pH of 5 indicate?', options: ['Acidic soil', 'Neutral soil', 'Alkaline soil'], answer: 0, why: 'Values below 7 are acidic.' },
  { id: 'q4', question: 'Break-even price is the price at which…', options: ['profit is highest', 'revenue equals expenses', 'yield is highest'], answer: 1, why: 'At break-even, revenue exactly covers cost.' },
  { id: 'q5', question: 'What can waterlogging do to roots?', options: ['Deprive them of oxygen', 'Make them grow faster', 'Nothing'], answer: 0, why: 'Saturated soil holds little air.' },
];

export const levelFor = (xp: number) => ({ level: Math.floor(xp / 200) + 1, title: ['Seedling', 'Grower', 'Cultivator', 'Agronomist', 'Master Farmer'][Math.min(4, Math.floor(xp / 200))], nextAt: (Math.floor(xp / 200) + 1) * 200 });
