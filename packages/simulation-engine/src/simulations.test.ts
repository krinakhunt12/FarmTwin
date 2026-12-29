import { describe, expect, it } from 'vitest';
import {
  analyseSoil, evaluateRotation, findCropProfile, insuranceOutcome, optimiseFarm, planDroneMission, runTournament,
  simulateDisaster, simulateIntercrop, simulatePestSpread, simulateSolar, stepHydroponics,
} from './index';

const plot = { id: 'p', name: 'A', cropName: 'Wheat', areaAcres: 2, soilMoisture: 55, growthPercent: 40, expectedYieldKg: 2800 };

describe('disaster', () => {
  const run = (intensity: number) => simulateDisaster([plot], { type: 'drought', intensity, durationDays: 20, recoveryIrrigation: true, recoveryDrainage: false }, () => 25);
  it('costs more the stronger it is and leaves the input untouched', () => {
    const copy = { ...plot };
    expect(run(90).disaster.yieldKg).toBeLessThan(run(20).disaster.yieldKg);
    expect(run(90).disaster.expenses).toBeGreaterThan(run(90).baseline.expenses);
    expect(plot).toEqual(copy);
  });
});

describe('cropping', () => {
  it('penalises monoculture against a rotation with a legume', () => {
    const mono = evaluateRotation([1, 2, 3].map((y) => ({ year: y, season: 'kharif' as const, cropName: 'Bajra' })), 5);
    const rotated = evaluateRotation([{ year: 1, season: 'kharif', cropName: 'Bajra' }, { year: 2, season: 'kharif', cropName: 'Groundnut' }, { year: 3, season: 'kharif', cropName: 'Bajra' }], 5);
    expect(rotated.endNitrogen).toBeGreaterThan(mono.endNitrogen);
    expect(mono.rows[2].warnings.join()).toContain('carry-over');
  });
  it('rejects over-allocation', () => {
    const part = { rowSpacingCm: 45, plantSpacingCm: 15, percent: 60 };
    expect(() => simulateIntercrop(2, [{ cropName: 'Cotton', ...part }, { cropName: 'Groundnut', ...part }])).toThrow(RangeError);
  });
});

describe('pests, energy, soil', () => {
  const base = { plots: [{ id: 'p', cropName: 'Cotton', areaAcres: 2, gridX: 0, gridY: 0, gridW: 4, gridH: 4, expectedYieldKg: 2000, pricePerKg: 60 }], cols: 4, rows: 4, pest: 'sucking_insects' as const, temperatureC: 28, humidity: 60, density: 60, days: 20, origins: [{ x: 0, y: 0 }], seed: 's' };
  it('spreads reproducibly and management reduces the damage', () => {
    const none = simulatePestSpread({ ...base, strategy: 'none' });
    expect(simulatePestSpread({ ...base, strategy: 'none' })).toEqual(none);
    expect(none.frames[19].affectedPercent).toBeGreaterThan(none.frames[0].affectedPercent);
    expect(simulatePestSpread({ ...base, strategy: 'targeted' }).yieldLossKg).toBeLessThan(none.yieldLossKg);
  });
  it('solar reduces grid draw and caps insurance payouts', () => {
    const cfg = { panelKw: 5, peakSunHours: 5.5, cloudCoverPercent: 10, pumpKw: 3.7, pumpStartHour: 9, pumpHours: 6, batteryKwh: 0, gridTariffInr: 8, installCostPerKwInr: 50000, batteryCostPerKwhInr: 20000, subsidyPercent: 0 };
    expect(simulateSolar(cfg).annualSavingInr).toBeGreaterThan(0);
    expect(simulateSolar({ ...cfg, panelKw: 0 }).renewableSharePercent).toBe(0);
    const policy = { cropValueInr: 100000, premiumInr: 2000, coveragePercent: 80, deductiblePercent: 10 };
    expect(insuranceOutcome(policy, 5).payoutInr).toBe(0);
    expect(insuranceOutcome(policy, 100).payoutInr).toBe(72000);
  });
  it('rates soil and flags deficiencies; hydroponic pH drifts', () => {
    const a = analyseSoil({ ph: 6.5, nitrogen: 150, potassium: 200 }, [findCropProfile('Wheat')]);
    expect(a.deficiencies).toEqual(['nitrogen']);
    const h = stepHydroponics({ cropName: 'Lettuce', plants: 100, reservoirLiters: 200, levelLiters: 200, ph: 6.48, ec: 1.2, waterTempC: 22, lightHours: 16, pumpMinutesPerHour: 15, growthPercent: 10, day: 0 });
    expect(h.metrics.alerts.join()).toContain('pH');
  });
});

describe('optimisation, tournament, drones', () => {
  const input = { landAcres: 8, waterLiters: 20_000_000, budgetInr: 150_000, labourPersonDays: 400, season: 'kharif' as const, irrigationMethod: 'drip' as const, objective: 'profit' as const };
  it('returns several strategies that respect every constraint', () => {
    const out = optimiseFarm(input);
    expect(out.strategies.length).toBeGreaterThan(1);
    for (const s of out.strategies) {
      expect(s.waterLiters).toBeLessThanOrEqual(input.waterLiters);
      expect(s.expenseInr).toBeLessThanOrEqual(input.budgetInr);
      expect(s.usedAcres).toBeLessThanOrEqual(input.landAcres);
    }
    expect(optimiseFarm({ ...input, budgetInr: 0 }).strategies).toEqual([]);
  });
  it('ranks contenders under identical weather, reproducibly', () => {
    const entries = [{ name: 'drip', cropName: 'Cotton', irrigationMethod: 'drip' as const, irrigationThreshold: 50 }, { name: 'flood', cropName: 'Cotton', irrigationMethod: 'flood' as const, irrigationThreshold: 50 }];
    const cfg = { seed: 'x', days: 60, areaAcres: 2, objective: 'water' as const };
    const ranked = runTournament(entries, cfg);
    expect(ranked[0].name).toBe('drip');
    expect(runTournament(entries, cfg)).toEqual(ranked);
  });
  it('refuses a mission the battery cannot fly', () => {
    expect(planDroneMission({ areaAcres: 200, swathM: 5, speedMs: 4, batteryPercent: 100, batteryMinutes: 20 }).feasible).toBe(false);
  });
});
