import { findCropProfile } from '../crops';
import { bound, cropCostPerAcre, r1 } from './common';

export const DISASTER_TYPES = [
  'drought', 'flooding', 'heatwave', 'frost', 'excessive_rainfall', 'water_shortage', 'strong_winds', 'cloudy_weather', 'soil_erosion', 'irrigation_failure',
] as const;
export type DisasterType = (typeof DISASTER_TYPES)[number];

interface Effect {
  moisture: number; // points per day at full intensity
  temp: number; // °C added
  growth: number; // fraction of growth rate lost
  damage: number; // fraction of final yield lost per day
  irrigation: number; // fraction of normal irrigation still possible to remove
  costPerAcreDay: number; // ₹ of extra response spending
  note: string;
}

/** Educational effect table: illustrative, not calibrated against field data. */
export const DISASTER_EFFECTS: Record<DisasterType, Effect> = {
  drought: { moisture: -3.5, temp: 3, growth: 0.3, damage: 0.004, irrigation: 0.5, costPerAcreDay: 90, note: 'Soil dries faster and less water is available.' },
  flooding: { moisture: 18, temp: -1, growth: 0.6, damage: 0.02, irrigation: 1, costPerAcreDay: 250, note: 'Waterlogging starves roots of air; drainage costs money.' },
  heatwave: { moisture: -3, temp: 8, growth: 0.25, damage: 0.008, irrigation: 0, costPerAcreDay: 80, note: 'Heat stress and faster evaporation.' },
  frost: { moisture: 0, temp: -18, growth: 0.8, damage: 0.03, irrigation: 0, costPerAcreDay: 120, note: 'Cold injury to tissue.' },
  excessive_rainfall: { moisture: 9, temp: -3, growth: 0.25, damage: 0.006, irrigation: 1, costPerAcreDay: 100, note: 'Saturated soil and disease-friendly weather.' },
  water_shortage: { moisture: -1.5, temp: 0, growth: 0.15, damage: 0.002, irrigation: 0.8, costPerAcreDay: 110, note: 'Irrigation supply is cut.' },
  strong_winds: { moisture: -2, temp: 0, growth: 0.1, damage: 0.012, irrigation: 0, costPerAcreDay: 60, note: 'Lodging and mechanical damage.' },
  cloudy_weather: { moisture: 0.5, temp: -3, growth: 0.45, damage: 0.002, irrigation: 0, costPerAcreDay: 20, note: 'Little light for photosynthesis.' },
  soil_erosion: { moisture: -0.5, temp: 0, growth: 0.2, damage: 0.007, irrigation: 0, costPerAcreDay: 180, note: 'Topsoil and nutrients wash or blow away.' },
  irrigation_failure: { moisture: -1.5, temp: 0, growth: 0.15, damage: 0.002, irrigation: 1, costPerAcreDay: 70, note: 'Pumps or lines are out of service.' },
};

export interface DisasterPlot { id: string; name: string; cropName: string; areaAcres: number; soilMoisture: number; growthPercent: number; expectedYieldKg: number }

export interface DisasterConfig {
  type: DisasterType;
  intensity: number; // 1–100
  durationDays: number;
  recoveryIrrigation: boolean;
  recoveryDrainage: boolean;
}

function runPlot(plot: DisasterPlot, cfg: DisasterConfig | null, days: number) {
  const crop = findCropProfile(plot.cropName);
  const target = (crop.moistureOptimalMin + crop.moistureOptimalMax) / 2;
  const effect = cfg ? DISASTER_EFFECTS[cfg.type] : null;
  const power = cfg ? cfg.intensity / 100 : 0;
  let moisture = plot.soilMoisture;
  let growth = plot.growthPercent;
  let loss = 0;
  let irrigationPoints = 0;
  let recoveredOn: number | null = null;
  const series = [];
  for (let day = 1; day <= days; day++) {
    const active = Boolean(cfg && day <= cfg.durationDays);
    moisture -= 2.2; // normal daily evapotranspiration
    if (active) moisture += effect!.moisture * power;
    else if (cfg?.recoveryDrainage && moisture > crop.moistureOptimalMax) moisture -= 6;
    // Normal management tops moisture back up to target, as far as the event allows.
    const supply = active ? 1 - effect!.irrigation * power : !cfg || cfg.recoveryIrrigation ? 1 : 0;
    const applied = bound(target - moisture, 0, 8) * supply;
    moisture = bound(moisture + applied, 0, 100);
    irrigationPoints += applied;
    const dry = bound((crop.moistureOptimalMin - moisture) / crop.moistureOptimalMin, 0, 1);
    const wet = bound((moisture - crop.moistureOptimalMax) / (100 - crop.moistureOptimalMax), 0, 1);
    const stress = bound(dry + wet + (active ? effect!.growth * power : 0), 0, 1);
    growth = Math.min(100, growth + (100 / crop.growthDurationDays) * (1 - stress));
    loss += (active ? effect!.damage * power : 0) + (dry + wet) * 0.006;
    if (cfg && !active && recoveredOn === null && stress < 0.05) recoveredOn = day - cfg.durationDays;
    series.push({ day, moisture: r1(moisture), growth: r1(growth), stress: Math.round(stress * 100), active });
  }
  loss = bound(loss, 0, 0.95);
  const yieldKg = Math.round(plot.expectedYieldKg * (1 - loss));
  // 1.45 moisture points per mm of water, over the plot area.
  const waterLiters = Math.round((irrigationPoints / 1.45) * plot.areaAcres * 4046.86);
  return { series, yieldKg, waterLiters, growth: r1(growth), recoveredOn };
}

export function simulateDisaster(plots: DisasterPlot[], cfg: DisasterConfig, pricePerKg: (crop: string) => number) {
  const days = cfg.durationDays + 30;
  const rows = plots.map((plot) => {
    const base = runPlot(plot, null, days);
    const hit = runPlot(plot, cfg, days);
    // Baseline is the reference estimate, so only the event's extra loss is applied.
    const eventYield = base.yieldKg > 0 ? Math.round(plot.expectedYieldKg * Math.min(1, hit.yieldKg / base.yieldKg)) : 0;
    const price = pricePerKg(plot.cropName);
    const cost = Math.round(cropCostPerAcre(plot.cropName) * plot.areaAcres);
    const extra = Math.round(DISASTER_EFFECTS[cfg.type].costPerAcreDay * (cfg.intensity / 100) * cfg.durationDays * plot.areaAcres);
    return {
      plotId: plot.id, plotName: plot.name, cropName: plot.cropName,
      baseline: { yieldKg: plot.expectedYieldKg, waterLiters: base.waterLiters, expenses: cost, profit: Math.round(plot.expectedYieldKg * price - cost), series: base.series },
      disaster: { yieldKg: eventYield, waterLiters: hit.waterLiters, expenses: cost + extra, profit: Math.round(eventYield * price - cost - extra), series: hit.series },
      recoveryDays: hit.recoveredOn,
    };
  });
  const total = (side: 'baseline' | 'disaster', key: 'yieldKg' | 'waterLiters' | 'expenses' | 'profit') => rows.reduce((s, row) => s + row[side][key], 0);
  const summary = (side: 'baseline' | 'disaster') => ({ yieldKg: total(side, 'yieldKg'), waterLiters: total(side, 'waterLiters'), expenses: total(side, 'expenses'), profit: total(side, 'profit') });
  return { note: DISASTER_EFFECTS[cfg.type].note, days, plots: rows, baseline: summary('baseline'), disaster: summary('disaster') };
}
