import {
  GROWTH_STAGE_ORDER,
  IRRIGATION_EFFICIENCY,
  type AlertSeverity,
  type CropSuitabilityProfile,
  type FinancialSummary,
  type GrowthStageName,
  type IrrigationAdviceResult,
  type IrrigationMethod,
  type PlantingSeason,
  type ScenarioComparisonResult,
  type ScenarioResultSummary,
  type SensorReadingSnapshot,
  type SoilType,
  type SustainabilityMetrics,
  type WhatIfParameters,
  type YieldEstimateResult,
  type YieldFactorBreakdown,
} from '@farmtwin/shared-types';
import { DEFAULT_CROPS, findCropProfile } from './crops';

export * from './crops';

export const SIMULATION_MODEL_VERSION = 'farmtwin-math-v1.0.0';

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/** Deterministic string hash to 32-bit seed (FNV-1a). */
export function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 seeded PRNG returning numbers in [0, 1). */
export function createSeededRng(seed: string | number): () => number {
  let state = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEASON_TEMP_BASE: Record<PlantingSeason, number> = {
  kharif: 30,
  rabi: 21,
  zaid: 35,
  annual: 28,
};

const SEASON_HUMIDITY_BASE: Record<PlantingSeason, number> = {
  kharif: 72,
  rabi: 46,
  zaid: 34,
  annual: 55,
};

const SOIL_RETENTION: Record<SoilType, number> = {
  black_cotton: 0.92,
  clay_loam: 0.88,
  alluvial: 0.78,
  red_loam: 0.68,
  sandy_loam: 0.6,
  saline: 0.65,
  sandy: 0.45,
};

export interface SensorStepInput {
  previous: Partial<SensorReadingSnapshot>;
  hourOfDay: number; // 0-24
  season: PlantingSeason;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  irrigationVolumeMm?: number; // direct irrigation added during this step
  forceRainfallMm?: number;
  temperatureDeltaC?: number;
  cropWaterDemandFactor?: number; // 0.5-1.5
  faultInjection?: boolean;
  stepHours?: number;
  /** Administrator-tunable multipliers for the physical rules (1 = default). */
  tuning?: { evaporation?: number; uptake?: number; rainChance?: number };
  rng: () => number;
}

/**
 * Coupled physical-rule virtual IoT simulation step.
 * Values influence each other: temperature drives evaporation, rainfall & irrigation raise moisture,
 * crop uptake reduces moisture & NPK, excessive moisture increases waterlogging risk.
 */
export function simulateNextReading(input: SensorStepInput): SensorReadingSnapshot {
  const {
    previous,
    hourOfDay,
    season,
    soilType,
    irrigationMethod,
    irrigationVolumeMm = 0,
    forceRainfallMm,
    temperatureDeltaC = 0,
    cropWaterDemandFactor = 1.0,
    faultInjection = false,
    stepHours = 1,
    rng,
  } = input;

  const hNorm = ((hourOfDay % 24) + 24) % 24;
  // Diurnal temperature peaks around 14:30 and bottoms around 04:30
  const diurnalWave = Math.sin(((hNorm - 8.5) / 24) * Math.PI * 2);
  const daylightWave = Math.max(0, Math.sin(((hNorm - 6) / 12) * Math.PI));

  const tempBase = SEASON_TEMP_BASE[season] + temperatureDeltaC;
  const airTemp = clamp(
    tempBase + diurnalWave * 6.5 + (rng() - 0.5) * 1.4,
    2,
    49
  );

  // Humidity moves inversely with diurnal temperature wave
  const humidityBase = SEASON_HUMIDITY_BASE[season];
  const rainfallChance = (season === 'kharif' ? 0.035 : season === 'rabi' ? 0.008 : 0.004) * (input.tuning?.rainChance ?? 1);
  const rainfall =
    forceRainfallMm !== undefined
      ? clamp(forceRainfallMm, 0, 80)
      : rng() < rainfallChance
        ? Number((2 + rng() * 14).toFixed(2))
        : 0;

  const humidity = clamp(
    humidityBase - diurnalWave * 14 + (rainfall > 0 ? 16 : 0) + (rng() - 0.5) * 4,
    12,
    99
  );

  // Soil temperature lags and dampens air temperature
  const prevSoilTemp = previous.soilTemperature ?? airTemp - 2;
  const soilTemp = clamp(prevSoilTemp * 0.72 + (airTemp - 1.8) * 0.28 + (rng() - 0.5) * 0.4, 5, 45);

  // Simplified ET0 (evapotranspiration in mm/hour) driven by temp, light & inverse humidity
  const vaporPressureFactor = clamp((100 - humidity) / 60, 0.25, 1.5);
  const etMmPerHour = clamp(
    ((airTemp * 0.018 + daylightWave * 0.18) * vaporPressureFactor * cropWaterDemandFactor),
    0.02,
    1.15
  );
  const etStep = etMmPerHour * stepHours;

  const retention = SOIL_RETENTION[soilType];
  const prevMoisture = previous.soilMoisture ?? 54;
  const efficiency = IRRIGATION_EFFICIENCY[irrigationMethod];
  const moistureGainFromIrrig = irrigationVolumeMm * efficiency * MOISTURE_POINTS_PER_MM;
  const moistureGainFromRain = rainfall * stepHours * 1.15 * retention;
  const evaporationLoss = etStep * (1.25 - retention * 0.45) * 0.4 * (input.tuning?.evaporation ?? 1);
  const cropUptakeLoss = 0.04 * stepHours * cropWaterDemandFactor * (input.tuning?.uptake ?? 1);

  let soilMoisture = clamp(
    prevMoisture + moistureGainFromIrrig + moistureGainFromRain - evaporationLoss - cropUptakeLoss,
    6,
    98
  );

  // Waterlogging risk spikes when moisture stays well above drainage capacity
  const drainagePenalty = soilType === 'black_cotton' || soilType === 'clay_loam' ? 0.15 : 0;
  const waterloggingRisk = clamp((soilMoisture - 76) / 22 + drainagePenalty * (soilMoisture > 70 ? 1 : 0), 0, 1);

  // Soil pH drifts gently with irrigation/rain leaching
  const prevPh = previous.soilPh ?? 6.8;
  const soilPh = clamp(prevPh + (rng() - 0.5) * 0.04 + (rainfall > 5 ? -0.02 : 0), 4.2, 9.2);

  // Nutrients deplete slightly with active crop uptake
  const uptakeN = 0.012 * stepHours * cropWaterDemandFactor;
  const nitrogen = clamp((previous.nitrogen ?? 92) - uptakeN + (rng() - 0.48) * 0.6, 5, 260);
  const phosphorus = clamp((previous.phosphorus ?? 48) - uptakeN * 0.35 + (rng() - 0.48) * 0.3, 4, 150);
  const potassium = clamp((previous.potassium ?? 54) - uptakeN * 0.45 + (rng() - 0.48) * 0.4, 5, 220);

  // Light intensity drops significantly during rain
  const cloudFactor = rainfall > 0 ? 0.38 : 1;
  const lightIntensity = clamp(
    daylightWave * 78000 * cloudFactor + (daylightWave > 0 ? rng() * 6000 : 0),
    0,
    105000
  );

  // Water flow active only when irrigating
  const waterFlow = irrigationVolumeMm > 0 ? clamp(irrigationVolumeMm * 8.5 + (rng() - 0.5) * 2, 0, 320) : 0;

  // Tank level drops with irrigation and recovers slightly if rainfall harvesting occurs
  const prevTank = previous.waterTankLevel ?? 72;
  const tankDrain = irrigationVolumeMm > 0 ? irrigationVolumeMm * 0.9 : 0;
  const tankHarvest = rainfall * 0.25;
  const waterTankLevel = clamp(prevTank - tankDrain + tankHarvest, 0, 100);

  // Optional sensor fault injection for alert testing
  if (faultInjection && rng() < 0.35) {
    soilMoisture = rng() < 0.5 ? 2 : 99;
  }

  return {
    soilMoisture: Number(soilMoisture.toFixed(1)),
    soilTemperature: Number(soilTemp.toFixed(1)),
    airTemperature: Number(airTemp.toFixed(1)),
    humidity: Number(humidity.toFixed(1)),
    soilPh: Number(soilPh.toFixed(2)),
    nitrogen: Number(nitrogen.toFixed(1)),
    phosphorus: Number(phosphorus.toFixed(1)),
    potassium: Number(potassium.toFixed(1)),
    lightIntensity: Number(lightIntensity.toFixed(0)),
    rainfall: Number(rainfall.toFixed(2)),
    waterTankLevel: Number(waterTankLevel.toFixed(1)),
    waterFlow: Number(waterFlow.toFixed(1)),
    evapotranspirationMm: Number((etMmPerHour * 24).toFixed(2)),
    waterloggingRisk: Number(waterloggingRisk.toFixed(2)),
    timestamp: new Date().toISOString(),
    simulated: true,
  };
}

/** Suitability score in [0.25, 1.1] for a value against an optimal band and hard limits. */
function bandSuitability(
  value: number,
  optMin: number,
  optMax: number,
  absMin: number,
  absMax: number
): number {
  if (value >= optMin && value <= optMax) return 1.0;
  if (value < optMin) {
    const span = Math.max(optMin - absMin, 1);
    return clamp(1 - (optMin - value) / span * 0.72, 0.2, 1);
  }
  const span = Math.max(absMax - optMax, 1);
  return clamp(1 - (value - optMax) / span * 0.72, 0.2, 1);
}

export const LITERS_PER_ACRE_MM = 4046.86;
/** Soil-moisture percentage points gained per mm of water that reaches the root zone. */
export const MOISTURE_POINTS_PER_MM = 1.45;

/** Moisture points added by applying a volume of water over an area. */
export function irrigationMoistureGain(volumeLiters: number, areaAcres: number, method: IrrigationMethod): number {
  if (volumeLiters <= 0 || areaAcres <= 0) return 0;
  const mm = volumeLiters / (areaAcres * LITERS_PER_ACRE_MM);
  return Number((mm * IRRIGATION_EFFICIENCY[method] * MOISTURE_POINTS_PER_MM).toFixed(2));
}

export function growthStageFromPercent(percent: number): GrowthStageName {
  const p = clamp(percent, 0, 100);
  if (p < 5) return 'land_preparation';
  if (p < 12) return 'sowing';
  if (p < 24) return 'germination';
  if (p < 48) return 'vegetative';
  if (p < 66) return 'flowering';
  if (p < 84) return 'crop_development';
  if (p < 95) return 'maturity';
  return 'harvesting';
}

export interface CropGrowthStepInput {
  crop: CropSuitabilityProfile;
  currentPercent: number;
  reading: Pick<SensorReadingSnapshot, 'airTemperature' | 'soilMoisture' | 'nitrogen' | 'phosphorus' | 'potassium' | 'lightIntensity'>;
  deltaDays: number;
}

export interface CropGrowthStepResult {
  growthPercent: number;
  stage: GrowthStageName;
  stressScore: number; // 0-100
  daysRemaining: number;
  estimatedHarvestDate: string;
  growthRateMultiplier: number;
}

export function simulateCropGrowthStep(input: CropGrowthStepInput): CropGrowthStepResult {
  const { crop, currentPercent, reading, deltaDays } = input;
  const tempScore = bandSuitability(reading.airTemperature, crop.tempOptimalMin, crop.tempOptimalMax, crop.tempMin, crop.tempMax);
  const moistureScore = bandSuitability(reading.soilMoisture, crop.moistureOptimalMin, crop.moistureOptimalMax, 8, 95);
  const nRatio = clamp(reading.nitrogen / Math.max(crop.nutrientTarget.n, 1), 0.3, 1.2);
  const pRatio = clamp(reading.phosphorus / Math.max(crop.nutrientTarget.p, 1), 0.3, 1.2);
  const kRatio = clamp(reading.potassium / Math.max(crop.nutrientTarget.k, 1), 0.3, 1.2);
  const nutrientScore = clamp((nRatio + pRatio + kRatio) / 3, 0.35, 1.05);
  const lightScore = reading.lightIntensity > 20000 ? 1.0 : clamp(0.65 + (reading.lightIntensity / 20000) * 0.35, 0.65, 1.0);

  const multiplier = clamp((tempScore * 0.3 + moistureScore * 0.35 + nutrientScore * 0.25 + lightScore * 0.1), 0.25, 1.12);
  const basePercentPerDay = 100 / Math.max(crop.growthDurationDays, 30);
  const nextPercent = clamp(currentPercent + basePercentPerDay * deltaDays * multiplier, 0, 100);
  const stressScore = Number(clamp((1 - Math.min(multiplier, 1)) * 125, 0, 100).toFixed(1));
  const remainingFraction = Math.max(0, 100 - nextPercent) / 100;
  const daysRemaining = Math.ceil(remainingFraction * crop.growthDurationDays / Math.max(multiplier, 0.4));
  const harvestDate = new Date(Date.now() + daysRemaining * 86400000).toISOString();

  return {
    growthPercent: Number(nextPercent.toFixed(3)),
    stage: growthStageFromPercent(nextPercent),
    stressScore,
    daysRemaining,
    estimatedHarvestDate: harvestDate,
    growthRateMultiplier: Number(multiplier.toFixed(2)),
  };
}

export interface IrrigationInput {
  crop: CropSuitabilityProfile;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  areaAcres: number;
  currentMoisture: number;
  temperatureC: number;
  humidityPercent: number;
  forecastRainfallMm: number;
  tankAvailableLiters: number;
  stage: GrowthStageName;
}

export const STAGE_KC: Record<GrowthStageName, number> = {
  land_preparation: 0.4,
  sowing: 0.5,
  germination: 0.65,
  vegetative: 0.95,
  flowering: 1.15,
  crop_development: 1.1,
  maturity: 0.75,
  harvesting: 0.35,
};

export function calculateIrrigationAdvice(input: IrrigationInput): IrrigationAdviceResult {
  const {
    crop,
    soilType,
    irrigationMethod,
    areaAcres,
    currentMoisture,
    temperatureC,
    humidityPercent,
    forecastRainfallMm,
    tankAvailableLiters,
    stage,
  } = input;

  const efficiency = IRRIGATION_EFFICIENCY[irrigationMethod];
  const et0MmPerDay = clamp((0.18 * temperatureC + (100 - humidityPercent) * 0.045), 1.5, 11.5);
  const kc = STAGE_KC[stage] ?? 0.9;
  const cropWaterMmPerDay = et0MmPerDay * kc;

  const moistureDeficit = Math.max(0, crop.moistureOptimalMin + 8 - currentMoisture);
  const waterloggingWarning = currentMoisture > crop.moistureOptimalMax + 14;
  // 1 acre-mm ≈ 4046.86 liters
  const retentionAdj = 1.15 - SOIL_RETENTION[soilType] * 0.25;
  const netMmNeeded = Math.max(0, (moistureDeficit / MOISTURE_POINTS_PER_MM + cropWaterMmPerDay) * retentionAdj - forecastRainfallMm * 0.75);
  const grossMmNeeded = netMmNeeded / Math.max(efficiency, 0.35);
  const volumeLiters = Math.round(grossMmNeeded * areaAcres * LITERS_PER_ACRE_MM);

  const flowRateLpm = irrigationMethod === 'drip' ? 45 * Math.max(areaAcres, 0.5) : irrigationMethod === 'sprinkler' ? 85 * Math.max(areaAcres, 0.5) : 160 * Math.max(areaAcres, 0.5);
  const durationMinutes = volumeLiters > 0 ? Math.max(15, Math.round(volumeLiters / flowRateLpm)) : 0;

  let urgency: IrrigationAdviceResult['urgency'] = 'none';
  let daysUntil = 4;
  if (waterloggingWarning || forecastRainfallMm > 18) {
    urgency = 'none';
    daysUntil = 5;
  } else if (currentMoisture < crop.moistureOptimalMin - 10) {
    urgency = 'urgent';
    daysUntil = 0;
  } else if (currentMoisture < crop.moistureOptimalMin) {
    urgency = 'soon';
    daysUntil = 1;
  } else if (moistureDeficit > 4) {
    urgency = 'scheduled';
    daysUntil = 2;
  }

  const waterShortageAlert = volumeLiters > tankAvailableLiters && urgency !== 'none';
  const recommendedDate = new Date(Date.now() + daysUntil * 86400000).toISOString();

  const reasoning = waterloggingWarning
    ? `Soil moisture (${currentMoisture}%) exceeds the preferred range for ${crop.name}. Pause irrigation to avoid waterlogging.`
    : forecastRainfallMm > 15
      ? `Expected rainfall (${forecastRainfallMm} mm) offsets near-term crop water demand (~${cropWaterMmPerDay.toFixed(1)} mm/day). Re-check after rain.`
      : urgency === 'urgent'
        ? `Moisture (${currentMoisture}%) is significantly below ${crop.name}'s optimal minimum (${crop.moistureOptimalMin}%). Irrigate today with ~${volumeLiters.toLocaleString()} L using ${irrigationMethod}.`
        : urgency === 'soon'
          ? `Moisture (${currentMoisture}%) is approaching the lower threshold. Schedule ~${volumeLiters.toLocaleString()} L within 24 hours.`
          : `Moisture (${currentMoisture}%) is within safe range. Next check scheduled in ${daysUntil} days (~${cropWaterMmPerDay.toFixed(1)} mm/day ETc).`;

  return {
    recommendedDate,
    recommendedVolumeLiters: urgency === 'none' ? 0 : volumeLiters,
    durationMinutes: urgency === 'none' ? 0 : durationMinutes,
    urgency,
    waterloggingWarning,
    waterShortageAlert,
    et0MmPerDay: Number(et0MmPerDay.toFixed(2)),
    efficiency,
    reasoning,
    estimatedDisclaimer: 'Estimated water-balance recommendation (heuristic). Always confirm with local soil feel and agronomic advice.',
  };
}

/** Pluggable yield model interface to allow future TensorFlow.js or external ML integration. */
export interface YieldModelInput {
  crop: CropSuitabilityProfile;
  areaAcres: number;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  temperatureC: number;
  soilMoisture: number;
  soilPh: number;
  nitrogen: number;
  phosphorus: number;
  potassium: number;
  growthProgressPercent?: number;
  environmentalStress?: number; // 0-100
}

export interface YieldModelAdapter {
  readonly version: string;
  predict(input: YieldModelInput): YieldEstimateResult;
}

export const defaultMathematicalYieldModel: YieldModelAdapter = {
  version: SIMULATION_MODEL_VERSION,
  predict(input: YieldModelInput): YieldEstimateResult {
    const {
      crop,
      areaAcres,
      soilType,
      irrigationMethod,
      temperatureC,
      soilMoisture,
      soilPh,
      nitrogen,
      phosphorus,
      potassium,
      growthProgressPercent = 100,
      environmentalStress = 0,
    } = input;

    const soilScore = crop.suitableSoils.includes(soilType) ? 1.02 : 0.78;
    const tempScore = bandSuitability(temperatureC, crop.tempOptimalMin, crop.tempOptimalMax, crop.tempMin, crop.tempMax);
    const moistureScore = bandSuitability(soilMoisture, crop.moistureOptimalMin, crop.moistureOptimalMax, 8, 95);
    const phScore = bandSuitability(soilPh, crop.phOptimalMin, crop.phOptimalMax, 4.0, 9.5);
    const nutrientAvg = clamp(
      (clamp(nitrogen / Math.max(crop.nutrientTarget.n, 1), 0.3, 1.15) +
        clamp(phosphorus / Math.max(crop.nutrientTarget.p, 1), 0.3, 1.15) +
        clamp(potassium / Math.max(crop.nutrientTarget.k, 1), 0.3, 1.15)) / 3,
      0.4,
      1.08
    );
    const irrigBonus = irrigationMethod === 'drip' ? 1.08 : irrigationMethod === 'sprinkler' ? 1.02 : irrigationMethod === 'manual' ? 0.96 : 0.9;
    const stressFactor = clamp(1 - environmentalStress * 0.0045, 0.55, 1);

    const factors: YieldFactorBreakdown[] = [
      {
        factor: 'Soil Compatibility',
        score: Number(soilScore.toFixed(2)),
        impactPercent: Math.round((soilScore - 1) * 100),
        explanation: crop.suitableSoils.includes(soilType)
          ? `${soilType.replace('_', ' ')} is well suited for ${crop.name}.`
          : `${soilType.replace('_', ' ')} is suboptimal for ${crop.name}.`,
      },
      {
        factor: 'Temperature Suitability',
        score: Number(tempScore.toFixed(2)),
        impactPercent: Math.round((tempScore - 1) * 100),
        explanation: `Current ${temperatureC.toFixed(1)}°C vs optimal ${crop.tempOptimalMin}–${crop.tempOptimalMax}°C.`,
      },
      {
        factor: 'Soil Moisture',
        score: Number(moistureScore.toFixed(2)),
        impactPercent: Math.round((moistureScore - 1) * 100),
        explanation: `Current ${soilMoisture.toFixed(1)}% vs optimal ${crop.moistureOptimalMin}–${crop.moistureOptimalMax}%.`,
      },
      {
        factor: 'Soil pH',
        score: Number(phScore.toFixed(2)),
        impactPercent: Math.round((phScore - 1) * 100),
        explanation: `pH ${soilPh.toFixed(2)} vs optimal ${crop.phOptimalMin}–${crop.phOptimalMax}.`,
      },
      {
        factor: 'Nutrient Availability (NPK)',
        score: Number(nutrientAvg.toFixed(2)),
        impactPercent: Math.round((nutrientAvg - 1) * 100),
        explanation: `N:${nitrogen.toFixed(0)} P:${phosphorus.toFixed(0)} K:${potassium.toFixed(0)} mg/kg relative to crop target.`,
      },
      {
        factor: 'Irrigation Efficiency',
        score: Number(irrigBonus.toFixed(2)),
        impactPercent: Math.round((irrigBonus - 1) * 100),
        explanation: `${irrigationMethod} irrigation efficiency (${Math.round(IRRIGATION_EFFICIENCY[irrigationMethod] * 100)}%).`,
      },
    ];

    const rawAdjustment = soilScore * tempScore * moistureScore * phScore * nutrientAvg * irrigBonus * stressFactor;
    const adjustmentFactor = clamp(rawAdjustment, 0.25, 1.25);
    const yieldPerAcreKg = Math.round(crop.baselineYieldKgPerAcre * adjustmentFactor);
    const expectedYieldKg = Math.round(yieldPerAcreKg * Math.max(areaAcres, 0));
    const worstCaseYieldKg = Math.round(expectedYieldKg * 0.78);
    const bestCaseYieldKg = Math.round(expectedYieldKg * 1.18);

    return {
      cropName: crop.name,
      areaAcres: Number(areaAcres.toFixed(2)),
      baselineYieldKgPerAcre: crop.baselineYieldKgPerAcre,
      adjustmentFactor: Number(adjustmentFactor.toFixed(3)),
      expectedYieldKg,
      worstCaseYieldKg,
      bestCaseYieldKg,
      yieldPerAcreKg,
      factors,
      modelVersion: this.version,
      assumptions: [
        'Heuristic multiplicative model: Baseline Yield × Area × Environmental Adjustment Factor.',
        `Growth progress context: ${growthProgressPercent.toFixed(0)}% (projects full-season outcome assuming current conditions persist).`,
        'Excludes catastrophic pest outbreaks, hailstorms, or unmodeled seed genetics.',
        'Not a scientifically validated ML prediction — swap YieldModelAdapter for calibrated models in production.',
      ],
      isScientificValidation: false,
    };
  },
};

export function estimateYield(input: YieldModelInput, adapter: YieldModelAdapter = defaultMathematicalYieldModel): YieldEstimateResult {
  return adapter.predict(input);
}

export function calculateFinancials(
  totalExpenses: number,
  estimatedYieldKg: number,
  sellingPricePerKg: number,
  areaAcres: number
): FinancialSummary {
  const safeExpenses = Math.max(0, totalExpenses);
  const safeYield = Math.max(0, estimatedYieldKg);
  const safePrice = Math.max(0, sellingPricePerKg);
  const safeArea = Math.max(0, areaAcres);

  const estimatedRevenue = safeYield * safePrice;
  const estimatedProfit = estimatedRevenue - safeExpenses;
  const roiPercent = safeExpenses > 0 ? (estimatedProfit / safeExpenses) * 100 : 0;
  const breakEvenPricePerKg = safeYield > 0 ? safeExpenses / safeYield : 0;
  const costPerAcre = safeArea > 0 ? safeExpenses / safeArea : 0;
  const costPerKg = safeYield > 0 ? safeExpenses / safeYield : 0;

  return {
    totalExpenses: Number(safeExpenses.toFixed(2)),
    estimatedRevenue: Number(estimatedRevenue.toFixed(2)),
    estimatedProfit: Number(estimatedProfit.toFixed(2)),
    roiPercent: Number(roiPercent.toFixed(1)),
    breakEvenPricePerKg: Number(breakEvenPricePerKg.toFixed(2)),
    costPerAcre: Number(costPerAcre.toFixed(2)),
    costPerKg: Number(costPerKg.toFixed(2)),
    currency: 'INR',
  };
}

export function calculateSustainability(params: {
  totalWaterLiters: number;
  areaAcres: number;
  estimatedYieldKg: number;
  irrigationMethod: IrrigationMethod;
  cropWaterRequirementMm: number;
  fertilizerKgTotal: number;
  energyKwh: number;
}): SustainabilityMetrics {
  const area = Math.max(params.areaAcres, 0.1);
  const yieldKg = Math.max(params.estimatedYieldKg, 1);
  const eff = IRRIGATION_EFFICIENCY[params.irrigationMethod];

  // Baseline flood irrigation requirement (50% efficiency) for comparison
  const baselineWaterLiters = Math.round((params.cropWaterRequirementMm * area * 4046.86) / 0.5);
  const waterSavingsPercent = baselineWaterLiters > 0 ? ((baselineWaterLiters - params.totalWaterLiters) / baselineWaterLiters) * 100 : 0;
  const waterPerAcreLiters = Math.round(params.totalWaterLiters / area);
  const waterPerKgYieldLiters = Number((params.totalWaterLiters / yieldKg).toFixed(1));
  const fertilizerKgPerAcre = Number((params.fertilizerKgTotal / area).toFixed(1));

  // Transparent composite score (0-100)
  const efficiencyComponent = eff * 40;
  const savingsComponent = clamp((waterSavingsPercent + 20) * 0.45, 0, 30);
  const fertComponent = clamp(20 - Math.max(0, fertilizerKgPerAcre - 100) * 0.12, 4, 20);
  const energyComponent = clamp(10 - (params.energyKwh / area) * 0.02, 2, 10);
  const score = Math.round(clamp(efficiencyComponent + savingsComponent + fertComponent + energyComponent, 0, 100));

  return {
    totalWaterLiters: Math.round(params.totalWaterLiters),
    waterPerAcreLiters,
    waterPerKgYieldLiters,
    baselineWaterLiters,
    waterSavingsPercent: Number(clamp(waterSavingsPercent, -100, 90).toFixed(1)),
    irrigationEfficiencyPercent: Math.round(eff * 100),
    fertilizerKgPerAcre,
    estimatedEnergyKwh: Number(params.energyKwh.toFixed(1)),
    sustainabilityScore: score,
    methodology: {
      baselineWaterLiters: 'Crop water requirement (mm) × area (acres) × 4046.86 L / 0.50 (flood baseline efficiency).',
      waterSavingsPercent: '(Baseline Water − Total Water) / Baseline Water × 100.',
      sustainabilityScore: '40% irrigation efficiency + 30% water savings + 20% fertilizer intensity + 10% energy intensity.',
    },
  };
}

export interface WhatIfBaseInput {
  cropName: string;
  areaAcres: number;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  temperatureC: number;
  soilMoisture: number;
  humidity: number;
  soilPh: number;
  nitrogen: number;
  phosphorus: number;
  potassium: number;
  baselineExpenseInr: number;
  sellingPricePerKgInr?: number;
  growthProgressPercent?: number;
}

export function compareWhatIfScenario(base: WhatIfBaseInput, params: WhatIfParameters): ScenarioComparisonResult {
  const evalSide = (
    label: string,
    cropName: string,
    irrigationMethod: IrrigationMethod,
    tempC: number,
    moisture: number,
    rainfallPct: number,
    irrigPct: number,
    fertCostPct: number,
    pricePct: number,
    droughtDays: number
  ): ScenarioResultSummary => {
    const crop = findCropProfile(cropName);
    const eff = IRRIGATION_EFFICIENCY[irrigationMethod];
    // Adjust moisture by rainfall, irrigation, and drought simulation
    const effectiveMoisture = clamp(
      moisture + rainfallPct * 0.16 + irrigPct * 0.22 - droughtDays * 0.85,
      8,
      96
    );
    const stress = clamp(
      Math.max(0, tempC - crop.tempOptimalMax) * 4.2 +
        Math.max(0, crop.moistureOptimalMin - effectiveMoisture) * 1.9 +
        droughtDays * 1.1,
      0,
      100
    );

    const yieldRes = estimateYield({
      crop,
      areaAcres: base.areaAcres,
      soilType: base.soilType,
      irrigationMethod,
      temperatureC: tempC,
      soilMoisture: effectiveMoisture,
      soilPh: base.soilPh,
      nitrogen: base.nitrogen,
      phosphorus: base.phosphorus,
      potassium: base.potassium,
      growthProgressPercent: base.growthProgressPercent ?? 65,
      environmentalStress: stress,
    });

    const baseWater = (crop.waterRequirementMm * base.areaAcres * 4046.86) / Math.max(eff, 0.35);
    const waterConsumptionLiters = Math.round(
      Math.max(0, baseWater * (1 + irrigPct / 100) * (1 - Math.min(rainfallPct, 50) * 0.0025))
    );

    const baseCropExpense =
      base.baselineExpenseInr > 0 && cropName.toLowerCase() === base.cropName.toLowerCase()
        ? base.baselineExpenseInr
        : (crop.estimatedSeedCostPerAcreInr + crop.estimatedFertilizerCostPerAcreInr + crop.estimatedLabourCostPerAcreInr) * base.areaAcres;

    const fertDelta = crop.estimatedFertilizerCostPerAcreInr * base.areaAcres * (fertCostPct / 100);
    const dripCapexShare = irrigationMethod === 'drip' && base.irrigationMethod !== 'drip' ? 4500 * base.areaAcres : 0;
    const totalExpensesInr = Math.max(0, baseCropExpense + fertDelta + dripCapexShare);

    const sellingPrice =
      (base.sellingPricePerKgInr && cropName.toLowerCase() === base.cropName.toLowerCase()
        ? base.sellingPricePerKgInr
        : crop.defaultPricePerKgInr) *
      (1 + pricePct / 100);

    const fin = calculateFinancials(totalExpensesInr, yieldRes.expectedYieldKg, sellingPrice, base.areaAcres);
    const sust = calculateSustainability({
      totalWaterLiters: waterConsumptionLiters,
      areaAcres: base.areaAcres,
      estimatedYieldKg: yieldRes.expectedYieldKg,
      irrigationMethod,
      cropWaterRequirementMm: crop.waterRequirementMm,
      fertilizerKgTotal: 110 * base.areaAcres,
      energyKwh: (waterConsumptionLiters / 1000) * 0.45,
    });

    return {
      label,
      cropName: crop.name,
      irrigationMethod,
      growthProgressPercent: Number(clamp((base.growthProgressPercent ?? 65) * (1 - stress * 0.003), 10, 100).toFixed(1)),
      cropStressScore: Number(stress.toFixed(1)),
      estimatedYieldKg: yieldRes.expectedYieldKg,
      yieldPerAcreKg: yieldRes.yieldPerAcreKg,
      waterConsumptionLiters,
      totalExpensesInr: fin.totalExpenses,
      estimatedRevenueInr: fin.estimatedRevenue,
      estimatedProfitInr: fin.estimatedProfit,
      roiPercent: fin.roiPercent,
      sustainabilityScore: sust.sustainabilityScore,
    };
  };

  const baseline = evalSide('Baseline', base.cropName, base.irrigationMethod, base.temperatureC, base.soilMoisture, 0, 0, 0, 0, 0);
  const modified = evalSide(
    'What-If Scenario',
    params.cropOverride || base.cropName,
    params.irrigationMethodOverride || base.irrigationMethod,
    base.temperatureC + params.temperatureDeltaC,
    base.soilMoisture,
    params.rainfallChangePercent,
    params.irrigationChangePercent,
    params.fertilizerCostChangePercent,
    params.sellingPriceChangePercent,
    params.droughtDays
  );

  const yieldDeltaKg = modified.estimatedYieldKg - baseline.estimatedYieldKg;
  const yieldDeltaPercent = baseline.estimatedYieldKg > 0 ? Number(((yieldDeltaKg / baseline.estimatedYieldKg) * 100).toFixed(1)) : 0;
  const waterDeltaLiters = modified.waterConsumptionLiters - baseline.waterConsumptionLiters;
  const waterDeltaPercent = baseline.waterConsumptionLiters > 0 ? Number(((waterDeltaLiters / baseline.waterConsumptionLiters) * 100).toFixed(1)) : 0;
  const expenseDeltaInr = Number((modified.totalExpensesInr - baseline.totalExpensesInr).toFixed(2));
  const revenueDeltaInr = Number((modified.estimatedRevenueInr - baseline.estimatedRevenueInr).toFixed(2));
  const profitDeltaInr = Number((modified.estimatedProfitInr - baseline.estimatedProfitInr).toFixed(2));
  const stressDelta = Number((modified.cropStressScore - baseline.cropStressScore).toFixed(1));
  const sustainabilityDelta = modified.sustainabilityScore - baseline.sustainabilityScore;

  const insights: string[] = [];
  if (profitDeltaInr > 0) insights.push(`Projected profit increases by ₹${Math.round(profitDeltaInr).toLocaleString('en-IN')} compared to baseline.`);
  else if (profitDeltaInr < 0) insights.push(`Projected profit declines by ₹${Math.round(Math.abs(profitDeltaInr)).toLocaleString('en-IN')} under this scenario.`);
  if (waterDeltaPercent < -5) insights.push(`Water usage drops by ${Math.abs(waterDeltaPercent)}%, improving drought resilience.`);
  if (stressDelta > 15) insights.push(`Crop stress rises by ${stressDelta} pts — consider irrigation scheduling or heat-tolerant varieties.`);
  if (params.cropOverride && params.cropOverride !== base.cropName) {
    insights.push(`Switching crop from ${base.cropName} to ${modified.cropName} shifts yield, water footprint, and cost structure.`);
  }
  if (params.irrigationMethodOverride === 'drip' && base.irrigationMethod !== 'drip') {
    insights.push('Includes an illustrative amortized drip-kit investment of ₹4,500/acre.');
  }

  return {
    baseline,
    modified,
    deltas: {
      yieldDeltaKg,
      yieldDeltaPercent,
      waterDeltaLiters,
      waterDeltaPercent,
      expenseDeltaInr,
      revenueDeltaInr,
      profitDeltaInr,
      stressDelta,
      sustainabilityDelta,
    },
    insights,
    modelVersion: SIMULATION_MODEL_VERSION,
  };
}

export interface GeneratedRecommendation {
  ruleId: string;
  title: string;
  explanation: string;
  severity: AlertSeverity;
  suggestedAction: string;
  supportingValues: Record<string, number | string>;
}

export function evaluateRecommendations(params: {
  crop: CropSuitabilityProfile;
  reading: SensorReadingSnapshot;
  forecastRainfallMm: number;
  budgetUtilizationPercent: number;
  growthLagPercent?: number;
  waterSavingAlternative?: { cropName: string; savingPercent: number };
}): GeneratedRecommendation[] {
  const { crop, reading, forecastRainfallMm, budgetUtilizationPercent, growthLagPercent = 0 } = params;
  const recs: GeneratedRecommendation[] = [];

  if (reading.soilMoisture < crop.moistureOptimalMin) {
    recs.push({
      ruleId: 'RULE_LOW_MOISTURE',
      title: `Soil moisture below threshold for ${crop.name}`,
      explanation: `Current simulated moisture (${reading.soilMoisture}%) is below the preferred minimum of ${crop.moistureOptimalMin}%.`,
      severity: reading.soilMoisture < crop.moistureOptimalMin - 12 ? 'critical' : 'warning',
      suggestedAction: 'Review the irrigation planner and schedule a measured irrigation cycle.',
      supportingValues: { soilMoisture: reading.soilMoisture, thresholdMin: crop.moistureOptimalMin },
    });
  }

  if (forecastRainfallMm > 12) {
    recs.push({
      ruleId: 'RULE_RAIN_EXPECTED',
      title: 'Rainfall expected — review irrigation schedule',
      explanation: `Forecast rainfall of ${forecastRainfallMm.toFixed(1)} mm may offset near-term soil evaporation.`,
      severity: 'info',
      suggestedAction: 'Pause or reduce scheduled irrigation until rainfall is confirmed.',
      supportingValues: { forecastRainfallMm, soilMoisture: reading.soilMoisture },
    });
  }

  if (reading.waterloggingRisk > 0.45) {
    recs.push({
      ruleId: 'RULE_WATERLOGGING',
      title: 'Elevated waterlogging risk detected',
      explanation: `High soil moisture (${reading.soilMoisture}%) raises root-zone oxygen stress risk (${Math.round(reading.waterloggingRisk * 100)}%).`,
      severity: 'warning',
      suggestedAction: 'Inspect field drainage channels and suspend automatic irrigation.',
      supportingValues: { soilMoisture: reading.soilMoisture, waterloggingRisk: reading.waterloggingRisk },
    });
  }

  if (reading.soilPh < crop.phOptimalMin || reading.soilPh > crop.phOptimalMax) {
    recs.push({
      ruleId: 'RULE_PH_OUT_OF_RANGE',
      title: `Soil pH outside preferred range for ${crop.name}`,
      explanation: `Observed simulated pH is ${reading.soilPh}, outside ${crop.phOptimalMin}–${crop.phOptimalMax}.`,
      severity: 'warning',
      suggestedAction: 'Conduct a certified laboratory soil test before applying any soil amendments.',
      supportingValues: { soilPh: reading.soilPh, optimalRange: `${crop.phOptimalMin}-${crop.phOptimalMax}` },
    });
  }

  if (reading.waterTankLevel < 25) {
    recs.push({
      ruleId: 'RULE_LOW_WATER_TANK',
      title: 'Water tank reserve is low',
      explanation: `Simulated storage tank level is at ${reading.waterTankLevel}%.`,
      severity: reading.waterTankLevel < 12 ? 'critical' : 'warning',
      suggestedAction: 'Refill storage reserves or prioritize high-value/critical-stage plots.',
      supportingValues: { waterTankLevel: reading.waterTankLevel },
    });
  }

  if (reading.airTemperature > crop.tempOptimalMax + 5) {
    recs.push({
      ruleId: 'RULE_HEAT_STRESS',
      title: 'High temperature stress alert',
      explanation: `Air temperature (${reading.airTemperature}°C) exceeds ${crop.name}'s comfort band (${crop.tempOptimalMax}°C).`,
      severity: 'warning',
      suggestedAction: 'Check canopy hydration during early morning and consider mulching to cut evaporation.',
      supportingValues: { airTemperature: reading.airTemperature, optimalMax: crop.tempOptimalMax },
    });
  }

  if (budgetUtilizationPercent > 90) {
    recs.push({
      ruleId: 'RULE_BUDGET_ALERT',
      title: budgetUtilizationPercent > 100 ? 'Seasonal budget exceeded' : 'Approaching seasonal budget limit',
      explanation: `Recorded farming expenses are at ${budgetUtilizationPercent.toFixed(1)}% of the planned budget.`,
      severity: budgetUtilizationPercent > 100 ? 'critical' : 'warning',
      suggestedAction: 'Audit upcoming labour and input expenses and adjust non-essential spending.',
      supportingValues: { budgetUtilizationPercent: Number(budgetUtilizationPercent.toFixed(1)) },
    });
  }

  if (growthLagPercent > 10) {
    recs.push({
      ruleId: 'RULE_GROWTH_LAG',
      title: 'Crop growth slower than baseline',
      explanation: `Simulated crop progression trails the expected timeline by ${growthLagPercent.toFixed(1)}%.`,
      severity: 'info',
      suggestedAction: 'Review recent moisture, nutrient, and temperature stress charts.',
      supportingValues: { growthLagPercent: Number(growthLagPercent.toFixed(1)) },
    });
  }

  if (params.waterSavingAlternative) {
    const alt = params.waterSavingAlternative;
    recs.push({
      ruleId: 'RULE_WATER_SAVING_ALTERNATIVE',
      title: `${alt.cropName} may need less water than ${crop.name}`,
      explanation: `Crop profiles suggest ${alt.cropName} needs about ${alt.savingPercent}% less seasonal water on the same soil.`,
      severity: 'info',
      suggestedAction: 'Compare both crops in the What-If Lab before planning the next season.',
      supportingValues: { alternative: alt.cropName, savingPercent: alt.savingPercent },
    });
  }

  return recs;
}

/** Lowest-water crop sharing the soil and a season, if it saves at least 25%. */
export function findWaterSavingAlternative(cropName: string, soilType: SoilType, crops: CropSuitabilityProfile[] = DEFAULT_CROPS) {
  const current = findCropProfile(cropName);
  const best = crops
    .filter((c) => c.name !== current.name && c.suitableSoils.includes(soilType) && c.seasons.some((s) => current.seasons.includes(s)))
    .sort((a, b) => a.waterRequirementMm - b.waterRequirementMm)[0];
  if (!best) return undefined;
  const savingPercent = Math.round((1 - best.waterRequirementMm / current.waterRequirementMm) * 100);
  return savingPercent >= 25 ? { cropName: best.name, savingPercent } : undefined;
}

export interface CropProfitabilityRow {
  cropName: string;
  scientificName: string;
  estimatedProductionKg: number;
  seedCostInr: number;
  fertilizerCostInr: number;
  labourCostInr: number;
  totalEstimatedCostInr: number;
  waterRequirementLiters: number;
  growingDurationDays: number;
  expectedSellingPriceInr: number;
  estimatedRevenueInr: number;
  estimatedProfitInr: number;
  roiPercent: number;
  soilSuitable: boolean;
  suitabilityScore: number; // 0-100
}

export function compareCropProfitability(params: {
  areaAcres: number;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  cropNames: string[];
  priority: 'profit' | 'water_saving' | 'low_investment' | 'short_duration';
  priceOverrides?: Record<string, number>;
}): CropProfitabilityRow[] {
  const { areaAcres, soilType, irrigationMethod, cropNames, priority, priceOverrides } = params;
  const eff = IRRIGATION_EFFICIENCY[irrigationMethod];

  const rawRows = cropNames.map((name) => {
    const crop = findCropProfile(name);
    const soilSuitable = crop.suitableSoils.includes(soilType);
    const yieldRes = estimateYield({
      crop,
      areaAcres,
      soilType,
      irrigationMethod,
      temperatureC: (crop.tempOptimalMin + crop.tempOptimalMax) / 2,
      soilMoisture: (crop.moistureOptimalMin + crop.moistureOptimalMax) / 2,
      soilPh: (crop.phOptimalMin + crop.phOptimalMax) / 2,
      nitrogen: crop.nutrientTarget.n,
      phosphorus: crop.nutrientTarget.p,
      potassium: crop.nutrientTarget.k,
    });
    const seedCostInr = Math.round(crop.estimatedSeedCostPerAcreInr * areaAcres);
    const fertilizerCostInr = Math.round(crop.estimatedFertilizerCostPerAcreInr * areaAcres);
    const labourCostInr = Math.round(crop.estimatedLabourCostPerAcreInr * areaAcres);
    const otherOps = Math.round(2500 * areaAcres);
    const totalEstimatedCostInr = seedCostInr + fertilizerCostInr + labourCostInr + otherOps;
    const waterRequirementLiters = Math.round((crop.waterRequirementMm * areaAcres * 4046.86) / Math.max(eff, 0.35));
    const expectedSellingPriceInr = priceOverrides?.[crop.name] ?? crop.defaultPricePerKgInr;
    const fin = calculateFinancials(totalEstimatedCostInr, yieldRes.expectedYieldKg, expectedSellingPriceInr, areaAcres);

    return {
      cropName: crop.name,
      scientificName: crop.scientificName,
      estimatedProductionKg: yieldRes.expectedYieldKg,
      seedCostInr,
      fertilizerCostInr,
      labourCostInr,
      totalEstimatedCostInr,
      waterRequirementLiters,
      growingDurationDays: crop.growthDurationDays,
      expectedSellingPriceInr,
      estimatedRevenueInr: fin.estimatedRevenue,
      estimatedProfitInr: fin.estimatedProfit,
      roiPercent: fin.roiPercent,
      soilSuitable,
      suitabilityScore: 0,
    };
  });

  const maxProfit = Math.max(...rawRows.map((r) => Math.max(r.estimatedProfitInr, 1)), 1);
  const maxWater = Math.max(...rawRows.map((r) => r.waterRequirementLiters), 1);
  const maxCost = Math.max(...rawRows.map((r) => r.totalEstimatedCostInr), 1);
  const maxDays = Math.max(...rawRows.map((r) => r.growingDurationDays), 1);

  const weights =
    priority === 'profit'
      ? { profit: 0.55, water: 0.15, cost: 0.15, duration: 0.15 }
      : priority === 'water_saving'
        ? { profit: 0.2, water: 0.55, cost: 0.15, duration: 0.1 }
        : priority === 'low_investment'
          ? { profit: 0.2, water: 0.15, cost: 0.5, duration: 0.15 }
          : { profit: 0.2, water: 0.15, cost: 0.15, duration: 0.5 };

  return rawRows
    .map((r) => {
      const pNorm = clamp(r.estimatedProfitInr / maxProfit, 0, 1);
      const wNorm = clamp(1 - r.waterRequirementLiters / (maxWater * 1.1), 0, 1);
      const cNorm = clamp(1 - r.totalEstimatedCostInr / (maxCost * 1.1), 0, 1);
      const dNorm = clamp(1 - r.growingDurationDays / (maxDays * 1.1), 0, 1);
      const soilBonus = r.soilSuitable ? 12 : -8;
      const score = clamp(
        (pNorm * weights.profit + wNorm * weights.water + cNorm * weights.cost + dNorm * weights.duration) * 90 + soilBonus,
        5,
        100
      );
      return { ...r, suitabilityScore: Math.round(score) };
    })
    .sort((a, b) => b.suitabilityScore - a.suitabilityScore);
}

export { DEFAULT_CROPS, GROWTH_STAGE_ORDER };
export * from './advanced/operations';
export * from './advanced/disaster';
export * from './advanced/cropping';
export * from './advanced/pest';
export * from './advanced/energy';
export * from './advanced/protected';
export * from './advanced/strategy';
export { CROP_FAMILY, familyOf, cropCostPerAcre } from './advanced/common';
export * from './advanced/insight';
export * from './advanced/automation';
export * from './advanced/assistant';
export * from './advanced/ecosystem';
