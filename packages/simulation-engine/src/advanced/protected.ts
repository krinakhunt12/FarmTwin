import { bound, r1, r2 } from './common';

/* ───── Greenhouse ───── */
export const GREENHOUSE_CROPS: Record<string, { tempMin: number; tempMax: number; days: number; yieldKgPerM2: number; priceInr: number }> = {
  Tomato: { tempMin: 20, tempMax: 27, days: 110, yieldKgPerM2: 9, priceInr: 25 },
  Capsicum: { tempMin: 21, tempMax: 28, days: 120, yieldKgPerM2: 6, priceInr: 45 },
  Cucumber: { tempMin: 22, tempMax: 30, days: 65, yieldKgPerM2: 8, priceInr: 20 },
  Lettuce: { tempMin: 15, tempMax: 22, days: 45, yieldKgPerM2: 3, priceInr: 80 },
  Strawberry: { tempMin: 16, tempMax: 24, days: 100, yieldKgPerM2: 3, priceInr: 200 },
};

export interface GreenhouseConfig {
  lengthM: number; widthM: number; heightM: number; cropName: string; targetTempC: number; ventilationPercent: number; fanOnAboveC: number;
  lightStartHour: number; lightHours: number; irrigationLitersPerM2: number; co2Ppm: number; outsideTempC: number; outsideHumidity: number; tariffInr: number;
}

export function simulateGreenhouseDay(c: GreenhouseConfig) {
  const crop = GREENHOUSE_CROPS[c.cropName] ?? GREENHOUSE_CROPS.Tomato;
  const area = c.lengthM * c.widthM;
  const vent = c.ventilationPercent / 100;
  let fanHours = 0;
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const outside = c.outsideTempC + 6 * Math.sin(((hour - 8) / 24) * 2 * Math.PI);
    const sun = hour >= 6 && hour < 18 ? Math.sin(((hour - 6 + 0.5) / 12) * Math.PI) : 0;
    let inside = outside + sun * 12 * (1 - vent * 0.7);
    if (inside < c.targetTempC - 4) inside += 3; // heat retained by closing vents at night
    const fan = inside > c.fanOnAboveC;
    if (fan) { fanHours++; inside = Math.max(outside + 1, inside - 5); }
    const light = ((hour - c.lightStartHour + 24) % 24) < c.lightHours;
    const humidity = bound(c.outsideHumidity + 15 * (1 - vent) - (inside - outside) * 1.5 - (fan ? 8 : 0), 20, 98);
    return { hour, outside: r1(outside), inside: r1(inside), humidity: Math.round(humidity), fan, light };
  });
  const tempFit = hours.reduce((s, h) => s + bound(1 - Math.max(crop.tempMin - h.inside, h.inside - crop.tempMax, 0) / 12, 0, 1), 0) / 24;
  const lightFit = bound((8 + c.lightHours * 0.5) / 12, 0, 1);
  // CO2 enrichment helps less when vents are open and it escapes.
  const co2Boost = 1 + bound((c.co2Ppm - 420) / 2000, 0, 0.25) * (1 - vent);
  const waterFit = bound(c.irrigationLitersPerM2 / 4, 0, 1);
  const growthFactor = tempFit * lightFit * waterFit * co2Boost;
  const energyKwh = r1(fanHours * area * 0.01 + c.lightHours * area * 0.02);
  const waterLiters = Math.round(c.irrigationLitersPerM2 * area);
  const cycleDays = Math.round(crop.days / bound(growthFactor, 0.2, 1.25));
  const cycleYield = Math.round(crop.yieldKgPerM2 * area * bound(growthFactor, 0, 1.25));
  const revenue = cycleYield * crop.priceInr;
  const running = Math.round(energyKwh * c.tariffInr * cycleDays + area * 60);
  const alerts = [
    ...(hours.some((h) => h.inside > crop.tempMax + 4) ? ['Internal temperature goes well above the crop range.'] : []),
    ...(hours.some((h) => h.inside < crop.tempMin - 4) ? ['Internal temperature goes well below the crop range.'] : []),
    ...(hours.some((h) => h.humidity > 90) ? ['Very high humidity: disease-friendly conditions.'] : []),
    ...(waterFit < 0.75 ? ['Irrigation is low for this crop.'] : []),
  ];
  const openYield = Math.round(crop.yieldKgPerM2 * area * 0.45);
  return {
    areaM2: r1(area), hours, fanHours, energyKwhPerDay: energyKwh, waterLitersPerDay: waterLiters, growthFactor: r2(growthFactor), cycleDays, cycleYieldKg: cycleYield, alerts,
    greenhouse: { revenue, cost: running, profit: revenue - running },
    openField: { revenue: openYield * crop.priceInr, cost: Math.round(area * 25), profit: openYield * crop.priceInr - Math.round(area * 25) },
  };
}

/* ───── Hydroponics ───── */
export const HYDRO_CROPS: Record<string, { phMin: number; phMax: number; ecMin: number; ecMax: number; days: number; gramsPerPlant: number; priceInr: number }> = {
  Lettuce: { phMin: 5.5, phMax: 6.5, ecMin: 0.8, ecMax: 1.4, days: 40, gramsPerPlant: 180, priceInr: 120 },
  Spinach: { phMin: 5.5, phMax: 6.6, ecMin: 1.4, ecMax: 2.2, days: 40, gramsPerPlant: 120, priceInr: 60 },
  Basil: { phMin: 5.5, phMax: 6.5, ecMin: 1.0, ecMax: 1.8, days: 45, gramsPerPlant: 100, priceInr: 250 },
  Strawberry: { phMin: 5.5, phMax: 6.2, ecMin: 1.0, ecMax: 1.6, days: 90, gramsPerPlant: 300, priceInr: 220 },
  Tomato: { phMin: 5.8, phMax: 6.3, ecMin: 2.0, ecMax: 3.5, days: 100, gramsPerPlant: 1500, priceInr: 30 },
};

export interface HydroState {
  cropName: string; plants: number; reservoirLiters: number; levelLiters: number; ph: number; ec: number; waterTempC: number;
  lightHours: number; pumpMinutesPerHour: number; growthPercent: number; day: number;
}

export function stepHydroponics(s: HydroState, tariffInr = 8) {
  const crop = HYDRO_CROPS[s.cropName] ?? HYDRO_CROPS.Lettuce;
  const size = 0.3 + s.growthPercent / 140;
  const used = Math.min(s.levelLiters, s.plants * 0.18 * size);
  const level = s.levelLiters - used;
  const ec = bound(s.ec - (s.plants * size * 0.9) / Math.max(50, s.reservoirLiters) * 0.2, 0, 6);
  const ph = bound(s.ph + 0.06, 3, 9);
  const dissolvedOxygen = r1(bound(14.6 - 0.33 * s.waterTempC + (s.pumpMinutesPerHour / 60) * 2.5, 2, 12));
  const alerts: string[] = [];
  if (ph < crop.phMin || ph > crop.phMax) alerts.push(`pH ${r2(ph)} is outside ${crop.phMin}–${crop.phMax}.`);
  if (ec < crop.ecMin) alerts.push('Nutrient concentration is below range.');
  if (ec > crop.ecMax) alerts.push('Nutrient concentration is above range.');
  if (dissolvedOxygen < 5) alerts.push('Dissolved oxygen is low.');
  if (level < s.reservoirLiters * 0.25) alerts.push('Reservoir is below 25%.');
  const health = bound(1 - alerts.length * 0.2 - (level <= 0 ? 0.8 : 0), 0, 1) * bound(s.lightHours / 14, 0, 1.1);
  const growth = Math.min(100, s.growthPercent + (100 / crop.days) * health);
  // Recirculated water: about 90% less than growing the same plants in soil.
  const energyKwh = r2((s.pumpMinutesPerHour / 60) * 24 * 0.06 + s.lightHours * s.plants * 0.012);
  return {
    state: { ...s, levelLiters: r1(level), ec: r2(ec), ph: r2(ph), growthPercent: r1(growth), day: s.day + 1 },
    metrics: { dissolvedOxygen, waterUsedLiters: r1(used), soilEquivalentLiters: r1(used * 10), energyKwh, energyCostInr: Math.round(energyKwh * tariffInr), alerts },
    harvest: { expectedKg: r1((s.plants * crop.gramsPerPlant) / 1000), expectedRevenueInr: Math.round(((s.plants * crop.gramsPerPlant) / 1000) * crop.priceInr) },
  };
}

/* ───── Soil laboratory ───── */
export const SOIL_RANGES = {
  ph: { low: 6.0, high: 7.8, unit: '' }, nitrogen: { low: 280, high: 560, unit: 'kg/ha' }, phosphorus: { low: 10, high: 25, unit: 'kg/ha' },
  potassium: { low: 110, high: 280, unit: 'kg/ha' }, organicMatter: { low: 0.8, high: 2.5, unit: '%' }, ec: { low: 0, high: 1, unit: 'dS/m' },
  moistureRetention: { low: 20, high: 45, unit: '%' }, salinity: { low: 0, high: 2, unit: 'g/kg' }, temperatureC: { low: 18, high: 32, unit: '°C' },
} as const;

export function analyseSoil(sample: Partial<Record<keyof typeof SOIL_RANGES, number | null>>, crops: Array<{ name: string; phOptimalMin: number; phOptimalMax: number }>) {
  const ratings = (Object.keys(SOIL_RANGES) as Array<keyof typeof SOIL_RANGES>)
    .filter((k) => typeof sample[k] === 'number')
    .map((k) => {
      const value = sample[k] as number;
      const { low, high, unit } = SOIL_RANGES[k];
      return { property: k, value, unit, rating: value < low ? 'low' : value > high ? 'high' : 'adequate', low, high };
    });
  const good = ratings.filter((x) => x.rating === 'adequate').length;
  const suitability = typeof sample.ph === 'number'
    ? crops.map((c) => {
        const off = Math.max(c.phOptimalMin - sample.ph!, sample.ph! - c.phOptimalMax, 0);
        const salt = Math.max(0, (sample.ec ?? 0) - 1) * 20;
        return { cropName: c.name, score: Math.round(bound(100 - off * 40 - salt, 0, 100)) };
      }).sort((a, b) => b.score - a.score)
    : [];
  return {
    healthScore: ratings.length ? Math.round((good / ratings.length) * 100) : null,
    ratings,
    deficiencies: ratings.filter((x) => x.rating === 'low' && ['nitrogen', 'phosphorus', 'potassium', 'organicMatter'].includes(x.property)).map((x) => x.property),
    suitability,
  };
}
