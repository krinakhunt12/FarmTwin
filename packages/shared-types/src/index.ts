export type UserRole = 'farmer' | 'expert' | 'admin';

export type SupportedLanguage = 'en' | 'hi' | 'gu';

export type AreaUnit = 'acre' | 'hectare' | 'bigha';

export type SoilType =
  | 'black_cotton'
  | 'alluvial'
  | 'sandy_loam'
  | 'red_loam'
  | 'clay_loam'
  | 'sandy'
  | 'saline';

export type IrrigationMethod = 'drip' | 'sprinkler' | 'flood' | 'manual';

export type PlantingSeason = 'kharif' | 'rabi' | 'zaid' | 'annual';

export type SensorType =
  | 'soil_moisture'
  | 'soil_temperature'
  | 'air_temperature'
  | 'humidity'
  | 'soil_ph'
  | 'npk_nitrogen'
  | 'npk_phosphorus'
  | 'npk_potassium'
  | 'light_intensity'
  | 'rainfall'
  | 'water_tank_level'
  | 'water_flow';

export type SensorStatus = 'online' | 'warning' | 'faulty' | 'offline';

export type GrowthStageName =
  | 'land_preparation'
  | 'sowing'
  | 'germination'
  | 'vegetative'
  | 'flowering'
  | 'crop_development'
  | 'maturity'
  | 'harvesting';

export const GROWTH_STAGE_ORDER: GrowthStageName[] = [
  'land_preparation',
  'sowing',
  'germination',
  'vegetative',
  'flowering',
  'crop_development',
  'maturity',
  'harvesting',
];

export type ExpenseCategory =
  | 'seeds'
  | 'fertilizers'
  | 'pesticides'
  | 'labour'
  | 'electricity'
  | 'irrigation'
  | 'machinery'
  | 'transportation'
  | 'land_rental'
  | 'equipment_maintenance'
  | 'other';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type RecommendationStatus = 'active' | 'read' | 'resolved' | 'dismissed';

export type AlertType =
  | 'low_soil_moisture'
  | 'high_temperature'
  | 'abnormal_soil_ph'
  | 'low_water_tank'
  | 'sensor_malfunction'
  | 'crop_stress'
  | 'irrigation_reminder'
  | 'budget_exceeded'
  | 'upcoming_harvest'
  | 'waterlogging_risk'
  | 'low_stock'
  | 'equipment_service' | 'automation';

export type FarmAssetType = 'sensor' | 'water_tank' | 'pipeline' | 'equipment' | 'pump';

export type WeatherMode = 'simulated' | 'real';

export type PlotOverlayMode = 'crop' | 'moisture' | 'health' | 'irrigation';

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  meta?: PaginationMeta;
  disclaimer?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  language: SupportedLanguage;
  emailVerified: boolean;
  phone?: string;
  region?: string;
  isActive: boolean;
  createdAt: string;
}

export interface FarmAssetItem {
  id: string;
  type: FarmAssetType;
  label: string;
  x: number;
  y: number;
  sensorType?: SensorType;
  capacityLiters?: number;
  status?: SensorStatus;
  linkedPlotId?: string;
}

export interface CropSuitabilityProfile {
  name: string;
  scientificName: string;
  color: string;
  suitableSoils: SoilType[];
  seasons: PlantingSeason[];
  growthDurationDays: number;
  tempOptimalMin: number;
  tempOptimalMax: number;
  tempMin: number;
  tempMax: number;
  moistureOptimalMin: number;
  moistureOptimalMax: number;
  phOptimalMin: number;
  phOptimalMax: number;
  waterRequirementMm: number;
  nutrientTarget: { n: number; p: number; k: number };
  baselineYieldKgPerAcre: number;
  yieldRangeMin: number;
  yieldRangeMax: number;
  defaultPricePerKgInr: number;
  estimatedSeedCostPerAcreInr: number;
  estimatedFertilizerCostPerAcreInr: number;
  estimatedLabourCostPerAcreInr: number;
  commonRisks: string[];
  agronomicSourceNote: string;
}

export interface SensorReadingSnapshot {
  soilMoisture: number; // %
  soilTemperature: number; // °C
  airTemperature: number; // °C
  humidity: number; // %
  soilPh: number; // pH
  nitrogen: number; // mg/kg
  phosphorus: number; // mg/kg
  potassium: number; // mg/kg
  lightIntensity: number; // lux
  rainfall: number; // mm/hr
  waterTankLevel: number; // %
  waterFlow: number; // L/min
  evapotranspirationMm: number;
  waterloggingRisk: number; // 0-1
  timestamp: string;
  simulated: true;
}

export interface YieldFactorBreakdown {
  factor: string;
  score: number; // 0-1.2
  impactPercent: number;
  explanation: string;
}

export interface YieldEstimateResult {
  cropName: string;
  areaAcres: number;
  baselineYieldKgPerAcre: number;
  adjustmentFactor: number;
  expectedYieldKg: number;
  worstCaseYieldKg: number;
  bestCaseYieldKg: number;
  yieldPerAcreKg: number;
  factors: YieldFactorBreakdown[];
  modelVersion: string;
  assumptions: string[];
  isScientificValidation: false;
}

export interface IrrigationAdviceResult {
  recommendedDate: string;
  recommendedVolumeLiters: number;
  durationMinutes: number;
  urgency: 'none' | 'scheduled' | 'soon' | 'urgent';
  waterloggingWarning: boolean;
  waterShortageAlert: boolean;
  et0MmPerDay: number;
  efficiency: number;
  reasoning: string;
  estimatedDisclaimer: string;
}

export interface FinancialSummary {
  totalExpenses: number;
  estimatedRevenue: number;
  estimatedProfit: number;
  roiPercent: number;
  breakEvenPricePerKg: number;
  costPerAcre: number;
  costPerKg: number;
  currency: 'INR';
}

export interface SustainabilityMetrics {
  totalWaterLiters: number;
  waterPerAcreLiters: number;
  waterPerKgYieldLiters: number;
  baselineWaterLiters: number;
  waterSavingsPercent: number;
  irrigationEfficiencyPercent: number;
  fertilizerKgPerAcre: number;
  estimatedEnergyKwh: number;
  sustainabilityScore: number; // 0-100
  methodology: Record<string, string>;
}

export interface WhatIfParameters {
  rainfallChangePercent: number; // -80 to +80
  temperatureDeltaC: number; // -5 to +10
  irrigationChangePercent: number; // -60 to +60
  cropOverride?: string;
  irrigationMethodOverride?: IrrigationMethod;
  fertilizerCostChangePercent: number; // -50 to +100
  sellingPriceChangePercent: number; // -60 to +80
  droughtDays: number; // 0 to 45
  humidityDeltaPercent: number; // -30 to +30
}

export interface ScenarioResultSummary {
  label: string;
  cropName: string;
  irrigationMethod: IrrigationMethod;
  growthProgressPercent: number;
  cropStressScore: number; // 0-100 (lower is better)
  estimatedYieldKg: number;
  yieldPerAcreKg: number;
  waterConsumptionLiters: number;
  totalExpensesInr: number;
  estimatedRevenueInr: number;
  estimatedProfitInr: number;
  roiPercent: number;
  sustainabilityScore: number;
}

export interface ScenarioComparisonResult {
  baseline: ScenarioResultSummary;
  modified: ScenarioResultSummary;
  deltas: {
    yieldDeltaKg: number;
    yieldDeltaPercent: number;
    waterDeltaLiters: number;
    waterDeltaPercent: number;
    expenseDeltaInr: number;
    revenueDeltaInr: number;
    profitDeltaInr: number;
    stressDelta: number;
    sustainabilityDelta: number;
  };
  insights: string[];
  modelVersion: string;
}

export interface SocketEventsMap {
  'sensor:updated': { farmId: string; sensorId: string; reading: SensorReadingSnapshot; type: SensorType; value: number; unit: string; status: SensorStatus };
  'simulation:started': { farmId: string; simulationId: string; speedMultiplier: number; seed: string };
  'simulation:paused': { farmId: string; simulationId: string };
  'simulation:completed': { farmId: string; simulationId: string };
  'crop:growth-updated': { farmId: string; plotId: string; growthPercent: number; stage: GrowthStageName; stressScore: number };
  'irrigation:started': { farmId: string; plotId: string; method: IrrigationMethod; volumeLiters: number };
  'irrigation:completed': { farmId: string; plotId: string; volumeLiters: number; newMoisture: number };
  'message:received': { fromId: string; fromName: string };
  'alert:created': { farmId: string; id: string; type: AlertType; severity: AlertSeverity; title: string; message: string; createdAt: string };
  'recommendation:created': { farmId: string; id: string; ruleId: string; severity: AlertSeverity; title: string; suggestedAction: string };
  'farm:updated': { farmId: string; updatedAt: string };
}

export const IRRIGATION_EFFICIENCY: Record<IrrigationMethod, number> = {
  drip: 0.9,
  sprinkler: 0.75,
  flood: 0.5,
  manual: 0.65,
};

export const AREA_TO_ACRES: Record<AreaUnit, number> = {
  acre: 1,
  hectare: 2.47105,
  bigha: 0.4, // Default Gujarat Saurashtra/generalized illustrative bigha (overrideable per farm)
};
