import { bound, r1 } from './common';
import { createSeededRng } from '../index';

export const PEST_TYPES = {
  sucking_insects: { label: 'Sucking insects', tempMin: 20, tempMax: 32, humidityMin: 40, rate: 0.28, maxLoss: 0.35, hosts: ['Cotton', 'Chilli', 'Cumin', 'Groundnut'] },
  caterpillars: { label: 'Chewing caterpillars', tempMin: 22, tempMax: 34, humidityMin: 50, rate: 0.22, maxLoss: 0.45, hosts: ['Cotton', 'Maize', 'Castor', 'Soybean', 'Tomato'] },
  fungal_disease: { label: 'Fungal disease', tempMin: 15, tempMax: 28, humidityMin: 70, rate: 0.3, maxLoss: 0.5, hosts: ['Wheat', 'Potato', 'Onion', 'Cumin', 'Groundnut'] },
  bacterial_blight: { label: 'Bacterial blight', tempMin: 24, tempMax: 34, humidityMin: 65, rate: 0.2, maxLoss: 0.4, hosts: ['Rice', 'Cotton', 'Tomato'] },
} as const;
export type PestType = keyof typeof PEST_TYPES;

/** Management approaches only; no products or dosages. */
export const PEST_STRATEGIES = {
  none: { label: 'No action', efficacy: 0, delayDays: 0, costPerAcre: 0 },
  scouting: { label: 'Scouting and removal', efficacy: 0.35, delayDays: 3, costPerAcre: 600 },
  biological: { label: 'Biological control', efficacy: 0.55, delayDays: 7, costPerAcre: 1400 },
  targeted: { label: 'Targeted treatment on expert advice', efficacy: 0.75, delayDays: 5, costPerAcre: 2200 },
} as const;
export type PestStrategy = keyof typeof PEST_STRATEGIES;

export interface PestPlot { id: string; cropName: string; areaAcres: number; gridX: number; gridY: number; gridW: number; gridH: number; expectedYieldKg: number; pricePerKg: number }

export function simulatePestSpread(cfg: {
  plots: PestPlot[]; cols: number; rows: number; pest: PestType; strategy: PestStrategy; temperatureC: number; humidity: number;
  density: number; days: number; origins: Array<{ x: number; y: number }>; seed: string;
}) {
  const pest = PEST_TYPES[cfg.pest];
  const strategy = PEST_STRATEGIES[cfg.strategy];
  const W = cfg.cols * 3;
  const H = cfg.rows * 3;
  const owner: Array<PestPlot | undefined> = Array.from({ length: W * H }, (_, i) => {
    const x = (i % W) / 3;
    const y = Math.floor(i / W) / 3;
    return cfg.plots.find((p) => x >= p.gridX && x < p.gridX + p.gridW && y >= p.gridY && y < p.gridY + p.gridH);
  });
  const rng = createSeededRng(cfg.seed);
  const noise = owner.map(() => 0.7 + rng() * 0.6);
  const tempFit = cfg.temperatureC >= pest.tempMin && cfg.temperatureC <= pest.tempMax ? 1 : bound(1 - Math.min(Math.abs(cfg.temperatureC - pest.tempMin), Math.abs(cfg.temperatureC - pest.tempMax)) / 10, 0.1, 1);
  const humidityFit = bound(1 - Math.max(0, pest.humidityMin - cfg.humidity) / 50, 0.15, 1);
  let cells = owner.map(() => 0);
  for (const o of cfg.origins) {
    const i = bound(Math.floor(o.y * 3), 0, H - 1) * W + bound(Math.floor(o.x * 3), 0, W - 1);
    cells[i] = 0.5;
  }
  const frames: Array<{ day: number; affectedPercent: number; cells: number[] }> = [];
  const planted = owner.filter(Boolean).length || 1;
  for (let day = 1; day <= cfg.days; day++) {
    const control = day > strategy.delayDays ? strategy.efficacy : 0;
    cells = cells.map((value, i) => {
      const plot = owner[i];
      const x = i % W;
      const near = [i - W, i + W, x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1].reduce((s, n) => s + (cells[n] ?? 0), 0) / 4;
      // Bare ground carries little of the pest; non-host crops carry less than hosts.
      const host = !plot ? 0.1 : (pest.hosts as readonly string[]).includes(plot.cropName) ? 1 : 0.35;
      const pressure = pest.rate * tempFit * humidityFit * host * (0.5 + cfg.density / 100) * noise[i];
      const grown = value + pressure * (value + near * 1.5) * (1 - value);
      return bound(grown * (1 - control * 0.3), 0, plot ? 1 : 0.2);
    });
    const affected = cells.filter((v, i) => owner[i] && v > 0.1).length;
    frames.push({ day, affectedPercent: r1((affected / planted) * 100), cells: cells.map((v) => Math.round(v * 100)) });
  }
  const impacts = cfg.plots.map((plot) => {
    const own = cells.filter((_, i) => owner[i]?.id === plot.id);
    const severity = own.reduce((s, v) => s + v, 0) / (own.length || 1);
    const lossKg = Math.round(plot.expectedYieldKg * pest.maxLoss * severity);
    return { plotId: plot.id, severityPercent: Math.round(severity * 100), stress: Math.round(severity * 100), yieldLossKg: lossKg, lossInr: Math.round(lossKg * plot.pricePerKg) };
  });
  const controlCost = Math.round(strategy.costPerAcre * cfg.plots.reduce((s, p) => s + p.areaAcres, 0));
  const lossInr = impacts.reduce((s, x) => s + x.lossInr, 0);
  return { width: W, height: H, frames, impacts, lossInr, controlCost, netImpactInr: lossInr + controlCost, yieldLossKg: impacts.reduce((s, x) => s + x.yieldLossKg, 0) };
}
