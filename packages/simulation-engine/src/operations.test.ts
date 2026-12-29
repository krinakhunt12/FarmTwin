import { describe, expect, it } from 'vitest';
import { accuracyMetrics, consumeBatches, forecastReservoir, straightLineDepreciation, waterBalanceStep } from './advanced/operations';

const tank = { capacityLiters: 1000, levelLiters: 500, surfaceAreaM2: 0, catchmentAreaM2: 0, runoffCoefficient: 1, leakageLitersPerDay: 0, rechargeLitersPerDay: 0 };

describe('water balance', () => {
  it('spills excess and never goes below zero', () => {
    const full = waterBalanceStep({ ...tank, catchmentAreaM2: 100 }, { rainfallMm: 20, demandLiters: 0, temperatureC: 5 });
    expect(full).toMatchObject({ level: 1000, overflow: 1500, shortfall: 0 });
    const dry = waterBalanceStep(tank, { rainfallMm: 0, demandLiters: 900, temperatureC: 5 });
    expect(dry).toMatchObject({ level: 0, outflow: 500, shortfall: 400 });
  });
  it('predicts the first day of shortage', () => {
    expect(forecastReservoir(tank, 10, 200, [], 5).shortageInDays).toBe(3);
  });
});

describe('inventory, depreciation and accuracy', () => {
  it('uses the earliest expiry first and refuses to oversell', () => {
    const batches = [
      { batchNo: 'late', quantity: 5, unitCost: 10, expiryDate: new Date('2030-01-01') },
      { batchNo: 'soon', quantity: 5, unitCost: 4, expiryDate: new Date('2027-01-01') },
    ];
    const used = consumeBatches(batches, 6)!;
    expect(used.value).toBe(30);
    expect(used.batches).toEqual([expect.objectContaining({ batchNo: 'late', quantity: 4 })]);
    expect(consumeBatches(batches, 11)).toBeNull();
  });
  it('depreciates no further than salvage value', () => {
    expect(straightLineDepreciation(1000, 100, 5, new Date('2000-01-01')).bookValue).toBe(100);
  });
  it('reports no accuracy without observations', () => {
    expect(accuracyMetrics([])).toBeNull();
    expect(accuracyMetrics([{ estimated: 110, actual: 100 }, { estimated: 90, actual: 100 }])).toMatchObject({ mae: 10, rmse: 10, bias: 0 });
  });
});
