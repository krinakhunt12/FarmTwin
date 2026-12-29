import { describe, expect, it } from 'vitest';
import { assessRisks, diffPlots, type PlotParams, type RiskInput } from './index';

const calm: RiskInput = {
  plots: [{ name: 'A', cropName: 'Wheat', soilMoisture: 60, stressScore: 10, soilPh: 6.8, nitrogen: 100 }],
  maxTempC: 30, forecastRainMm: 5, humidity: 50, storedWaterLiters: 100000, dailyWaterNeedLiters: 1000, budgetInr: 100000, spentInr: 10000, overdueEquipment: [], prices: [],
};

describe('risk rules', () => {
  it('stays low when nothing is wrong', () => {
    expect(assessRisks(calm).every((r) => r.severity === 'low')).toBe(true);
  });
  it('raises water and budget risk with stated factors', () => {
    const risks = assessRisks({ ...calm, storedWaterLiters: 2000, spentInr: 110000 });
    const by = Object.fromEntries(risks.map((r) => [r.category, r]));
    expect(by.water_shortage.severity).toBe('high');
    expect(by.budget.factors[0]).toContain('110%');
    expect(risks[0].score).toBeGreaterThanOrEqual(risks[1].score);
  });
});

describe('version diff', () => {
  const p: PlotParams = { plotId: '1', name: 'A', cropName: 'Wheat', area: 2, areaUnit: 'acre', soilType: 'alluvial', irrigationMethod: 'drip', gridX: 0, gridY: 0, gridW: 1, gridH: 1 };
  it('lists changed, added and removed plots', () => {
    expect(diffPlots([p], [{ ...p, cropName: 'Cotton' }, { ...p, plotId: '2', name: 'B' }])).toHaveLength(2);
    expect(diffPlots([p], [])[0].to).toBeNull();
  });
});
