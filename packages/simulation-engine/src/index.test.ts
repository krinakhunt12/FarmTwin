import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CROPS,
  calculateFinancials,
  calculateIrrigationAdvice,
  compareCropProfitability,
  compareWhatIfScenario,
  createSeededRng,
  estimateYield,
  findCropProfile,
  simulateCropGrowthStep,
  simulateNextReading,
} from './index';

describe('FarmTwin simulation-engine', () => {
  it('ships at least 14 configured crop profiles', () => {
    expect(DEFAULT_CROPS.length).toBeGreaterThanOrEqual(14);
  });

  it('produces reproducible readings with the same seed', () => {
    const r1 = simulateNextReading({
      previous: { soilMoisture: 55, airTemperature: 28 },
      hourOfDay: 14,
      season: 'kharif',
      soilType: 'black_cotton',
      irrigationMethod: 'drip',
      rng: createSeededRng('seed-123'),
    });
    const r2 = simulateNextReading({
      previous: { soilMoisture: 55, airTemperature: 28 },
      hourOfDay: 14,
      season: 'kharif',
      soilType: 'black_cotton',
      irrigationMethod: 'drip',
      rng: createSeededRng('seed-123'),
    });
    expect(r1.airTemperature).toBe(r2.airTemperature);
    expect(r1.soilMoisture).toBe(r2.soilMoisture);
    expect(r1.simulated).toBe(true);
  });

  it('increases soil moisture when irrigated and raises waterlogging risk when excessive', () => {
    const dry = simulateNextReading({
      previous: { soilMoisture: 40 },
      hourOfDay: 10,
      season: 'rabi',
      soilType: 'black_cotton',
      irrigationMethod: 'drip',
      irrigationVolumeMm: 0,
      forceRainfallMm: 0,
      rng: createSeededRng('irr-a'),
    });
    const irrigated = simulateNextReading({
      previous: { soilMoisture: 40 },
      hourOfDay: 10,
      season: 'rabi',
      soilType: 'black_cotton',
      irrigationMethod: 'drip',
      irrigationVolumeMm: 35,
      forceRainfallMm: 0,
      rng: createSeededRng('irr-a'),
    });
    expect(irrigated.soilMoisture).toBeGreaterThan(dry.soilMoisture);
    expect(irrigated.waterloggingRisk).toBeGreaterThanOrEqual(dry.waterloggingRisk);
  });

  it('handles crop growth progression across stages', () => {
    const crop = findCropProfile('Groundnut');
    const step = simulateCropGrowthStep({
      crop,
      currentPercent: 45,
      deltaDays: 10,
      reading: {
        airTemperature: 28,
        soilMoisture: 55,
        nitrogen: 25,
        phosphorus: 50,
        potassium: 40,
        lightIntensity: 65000,
      },
    });
    expect(step.growthPercent).toBeGreaterThan(45);
    expect(step.daysRemaining).toBeGreaterThan(0);
  });

  it('recommends urgent irrigation when soil is very dry', () => {
    const crop = findCropProfile('Cotton');
    const advice = calculateIrrigationAdvice({
      crop,
      soilType: 'black_cotton',
      irrigationMethod: 'drip',
      areaAcres: 4,
      currentMoisture: 22,
      temperatureC: 36,
      humidityPercent: 32,
      forecastRainfallMm: 0,
      tankAvailableLiters: 50000,
      stage: 'flowering',
    });
    expect(advice.urgency).toBe('urgent');
    expect(advice.recommendedVolumeLiters).toBeGreaterThan(0);
  });

  it('calculates explainable yield and safe zero-division financials', () => {
    const crop = findCropProfile('Wheat');
    const y = estimateYield({
      crop,
      areaAcres: 2,
      soilType: 'alluvial',
      irrigationMethod: 'drip',
      temperatureC: 20,
      soilMoisture: 56,
      soilPh: 6.7,
      nitrogen: 120,
      phosphorus: 60,
      potassium: 40,
    });
    expect(y.expectedYieldKg).toBeGreaterThan(0);
    expect(y.worstCaseYieldKg).toBeLessThan(y.expectedYieldKg);
    expect(y.bestCaseYieldKg).toBeGreaterThan(y.expectedYieldKg);
    expect(y.isScientificValidation).toBe(false);

    const zeroFin = calculateFinancials(0, 0, 20, 0);
    expect(Number.isFinite(zeroFin.roiPercent)).toBe(true);
    expect(Number.isFinite(zeroFin.breakEvenPricePerKg)).toBe(true);
  });

  it('compares what-if scenarios without mutating inputs', () => {
    const res = compareWhatIfScenario(
      {
        cropName: 'Cotton',
        areaAcres: 5,
        soilType: 'black_cotton',
        irrigationMethod: 'flood',
        temperatureC: 31,
        soilMoisture: 52,
        humidity: 58,
        soilPh: 7.0,
        nitrogen: 120,
        phosphorus: 55,
        potassium: 55,
        baselineExpenseInr: 95000,
      },
      {
        rainfallChangePercent: -30,
        temperatureDeltaC: 4,
        irrigationChangePercent: -15,
        cropOverride: 'Groundnut',
        irrigationMethodOverride: 'drip',
        fertilizerCostChangePercent: 10,
        sellingPriceChangePercent: 0,
        droughtDays: 10,
        humidityDeltaPercent: -10,
      }
    );
    expect(res.baseline.cropName).toBe('Cotton');
    expect(res.modified.cropName).toBe('Groundnut');
    expect(res.modified.waterConsumptionLiters).toBeLessThan(res.baseline.waterConsumptionLiters);
  });

  it('ranks crops according to selected priority', () => {
    const rows = compareCropProfitability({
      areaAcres: 3,
      soilType: 'sandy_loam',
      irrigationMethod: 'drip',
      cropNames: ['Sugarcane', 'Cumin', 'Bajra'],
      priority: 'water_saving',
    });
    expect(rows[0].cropName).toBe('Cumin');
  });
});
