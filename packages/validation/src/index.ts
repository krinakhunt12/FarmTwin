import { z } from 'zod';

export const userRoleSchema = z.enum(['farmer', 'expert', 'admin']);
export const languageSchema = z.enum(['en', 'hi', 'gu']);
export const areaUnitSchema = z.enum(['acre', 'hectare', 'bigha']);
export const soilTypeSchema = z.enum([
  'black_cotton',
  'alluvial',
  'sandy_loam',
  'red_loam',
  'clay_loam',
  'sandy',
  'saline',
]);
export const irrigationMethodSchema = z.enum(['drip', 'sprinkler', 'flood', 'manual']);
export const plantingSeasonSchema = z.enum(['kharif', 'rabi', 'zaid', 'annual']);
export const sensorTypeSchema = z.enum([
  'soil_moisture',
  'soil_temperature',
  'air_temperature',
  'humidity',
  'soil_ph',
  'npk_nitrogen',
  'npk_phosphorus',
  'npk_potassium',
  'light_intensity',
  'rainfall',
  'water_tank_level',
  'water_flow',
]);
export const expenseCategorySchema = z.enum([
  'seeds',
  'fertilizers',
  'pesticides',
  'labour',
  'electricity',
  'irrigation',
  'machinery',
  'transportation',
  'land_rental',
  'equipment_maintenance',
  'other',
]);

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  role: z.enum(['farmer', 'expert']).optional().default('farmer'),
  language: languageSchema.optional().default('en'),
  phone: z.string().trim().max(20).optional(),
  region: z.string().trim().max(80).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/[0-9]/),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  language: languageSchema.optional(),
  phone: z.string().trim().max(20).optional(),
  region: z.string().trim().max(80).optional(),
});

export const farmAssetSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(['sensor', 'water_tank', 'pipeline', 'equipment', 'pump']),
  label: z.string().trim().min(1).max(60),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  sensorType: sensorTypeSchema.optional(),
  capacityLiters: z.number().min(0).max(10000000).optional(),
  status: z.enum(['online', 'warning', 'faulty', 'offline']).optional(),
  linkedPlotId: z.string().optional(),
});

export const createFarmSchema = z.object({
  name: z.string().trim().min(2).max(100),
  location: z.string().trim().min(2).max(160),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional().default('Gujarat'),
  coordinates: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .optional(),
  totalArea: z.number().positive().max(100000),
  areaUnit: areaUnitSchema.default('acre'),
  bighaToAcre: z.number().min(0.1).max(2).optional().default(0.4),
  soilType: soilTypeSchema.default('black_cotton'),
  irrigationMethod: irrigationMethodSchema.default('drip'),
  waterTankCapacityLiters: z.number().min(1000).max(50000000).optional().default(50000),
  gridCols: z.number().int().min(2).max(12).optional().default(6),
  gridRows: z.number().int().min(2).max(12).optional().default(4),
  assets: z.array(farmAssetSchema).max(200).optional().default([]),
  boundary: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).max(40).optional(),
  autoIrrigation: z.boolean().optional(),
  priceOverrides: z.record(z.string().regex(/^[A-Za-z ]{2,60}$/), z.number().positive().max(5000)).optional(),
});

export const shareFarmSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  permission: z.enum(['view', 'comment', 'edit']).default('view'),
});

export const updateSensorSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  status: z.enum(['online', 'warning', 'faulty', 'offline']).optional(),
  faultInjection: z.boolean().optional(),
  minLimit: z.number().optional(),
  maxLimit: z.number().optional(),
  positionX: z.number().min(0).max(100).optional(),
  positionY: z.number().min(0).max(100).optional(),
});

export const createRecommendationSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().optional().nullable(),
  title: z.string().trim().min(4).max(160),
  explanation: z.string().trim().min(10).max(1000),
  suggestedAction: z.string().trim().min(4).max(400),
  severity: z.enum(['info', 'warning', 'critical']).default('info'),
});

export const platformSettingsSchema = z.object({
  alertCooldownMinutes: z.number().int().min(1).max(1440).optional(),
  evaporationFactor: z.number().min(0.2).max(3).optional(),
  cropUptakeFactor: z.number().min(0.2).max(3).optional(),
  rainChanceFactor: z.number().min(0).max(5).optional(),
  heatAlertMarginC: z.number().min(0).max(15).optional(),
});

export const updateFarmSchema = createFarmSchema.partial();

export const createPlotSchema = z.object({
  name: z.string().trim().min(1).max(80),
  cropId: z.string().optional().nullable(),
  cropName: z.string().trim().max(60).optional(),
  area: z.number().positive().max(50000),
  areaUnit: areaUnitSchema.optional().default('acre'),
  soilType: soilTypeSchema.optional(),
  irrigationMethod: irrigationMethodSchema.optional(),
  gridX: z.number().int().min(0).max(20).default(0),
  gridY: z.number().int().min(0).max(20).default(0),
  gridW: z.number().int().min(1).max(12).default(1),
  gridH: z.number().int().min(1).max(12).default(1),
  plantedDate: z.string().optional(),
  soilMoisture: z.number().min(0).max(100).optional().default(52),
  soilPh: z.number().min(3.5).max(10).optional().default(6.8),
});

export const updatePlotSchema = createPlotSchema.partial();

export const createCropSchema = z.object({
  name: z.string().trim().min(2).max(60),
  scientificName: z.string().trim().min(2).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#738A52'),
  imageUrl: z.string().url().optional().or(z.literal('')),
  suitableSoils: z.array(soilTypeSchema).min(1),
  seasons: z.array(plantingSeasonSchema).min(1),
  growthDurationDays: z.number().int().min(20).max(450),
  tempOptimalMin: z.number().min(0).max(50),
  tempOptimalMax: z.number().min(0).max(55),
  tempMin: z.number().min(-5).max(50),
  tempMax: z.number().min(5).max(60),
  moistureOptimalMin: z.number().min(5).max(95),
  moistureOptimalMax: z.number().min(10).max(100),
  phOptimalMin: z.number().min(3.5).max(9),
  phOptimalMax: z.number().min(4).max(9.5),
  waterRequirementMm: z.number().min(50).max(3000),
  nutrientTarget: z.object({
    n: z.number().min(0).max(500),
    p: z.number().min(0).max(300),
    k: z.number().min(0).max(500),
  }),
  baselineYieldKgPerAcre: z.number().positive().max(100000),
  yieldRangeMin: z.number().positive().max(100000),
  yieldRangeMax: z.number().positive().max(120000),
  defaultPricePerKgInr: z.number().positive().max(5000),
  estimatedSeedCostPerAcreInr: z.number().min(0).max(200000).default(2000),
  estimatedFertilizerCostPerAcreInr: z.number().min(0).max(200000).default(3500),
  estimatedLabourCostPerAcreInr: z.number().min(0).max(300000).default(6000),
  commonRisks: z.array(z.string()).default([]),
  agronomicSourceNote: z.string().default('Illustrative agronomic default — verify with local KVK/extension office.'),
});

export const createSensorSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().optional().nullable(),
  name: z.string().trim().min(2).max(80),
  type: sensorTypeSchema,
  unit: z.string().trim().min(1).max(20),
  positionX: z.number().min(0).max(100).default(50),
  positionY: z.number().min(0).max(100).default(50),
  minLimit: z.number().optional(),
  maxLimit: z.number().optional(),
  faultInjection: z.boolean().optional().default(false),
});

export const simulationControlSchema = z.object({
  farmId: z.string().min(1),
  seed: z.string().trim().min(1).max(64).optional().default('farmtwin-2026'),
  speedMultiplier: z.number().int().min(1).max(24).optional().default(1),
  intervalMs: z.number().int().min(2000).max(60000).optional().default(8000),
  season: plantingSeasonSchema.optional().default('kharif'),
  simulateRainfall: z.boolean().optional().default(false),
});

export const whatIfParametersSchema = z.object({
  rainfallChangePercent: z.number().min(-80).max(80).default(0),
  temperatureDeltaC: z.number().min(-5).max(10).default(0),
  irrigationChangePercent: z.number().min(-60).max(60).default(0),
  cropOverride: z.string().trim().max(60).optional(),
  irrigationMethodOverride: irrigationMethodSchema.optional(),
  fertilizerCostChangePercent: z.number().min(-50).max(100).default(0),
  sellingPriceChangePercent: z.number().min(-60).max(80).default(0),
  droughtDays: z.number().int().min(0).max(45).default(0),
  humidityDeltaPercent: z.number().min(-30).max(30).default(0),
});

export const createScenarioSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().optional().nullable(),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).optional(),
  parameters: whatIfParametersSchema,
});

export const createIrrigationScheduleSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().min(1),
  method: irrigationMethodSchema,
  scheduledAt: z.string(),
  durationMinutes: z.number().int().min(5).max(720),
  volumeLiters: z.number().positive().max(5000000),
  isAutomatic: z.boolean().optional().default(false),
  notes: z.string().trim().max(300).optional(),
});

export const triggerManualIrrigationSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().min(1),
  method: irrigationMethodSchema,
  volumeLiters: z.number().positive().max(5000000),
  durationMinutes: z.number().int().min(5).max(720).default(45),
});

export const createExpenseSchema = z.object({
  farmId: z.string().min(1),
  plotId: z.string().optional().nullable(),
  cropName: z.string().trim().max(60).optional(),
  category: expenseCategorySchema,
  amount: z.number().positive().max(100000000),
  currency: z.string().default('INR'),
  date: z.string(),
  description: z.string().trim().min(2).max(300),
  isRecurring: z.boolean().optional().default(false),
  recurringInterval: z.enum(['weekly', 'monthly', 'seasonal']).optional(),
});

export const createBudgetSchema = z.object({
  farmId: z.string().min(1),
  name: z.string().trim().min(2).max(100),
  periodType: z.enum(['monthly', 'seasonal']).default('seasonal'),
  season: plantingSeasonSchema.optional(),
  startDate: z.string(),
  endDate: z.string(),
  limitAmount: z.number().positive().max(500000000),
  categoryLimits: z.record(expenseCategorySchema, z.number().min(0)).optional(),
});

export const createKnowledgeArticleSchema = z.object({
  title: z.string().trim().min(4).max(160),
  summary: z.string().trim().min(10).max(400),
  content: z.string().trim().min(20).max(20000),
  category: z.enum([
    'crop_cultivation',
    'soil_management',
    'irrigation',
    'sustainable_farming',
    'seasonal_planning',
    'agtech',
    'budgeting',
  ]),
  language: languageSchema.default('en'),
  tags: z.array(z.string().trim().max(30)).max(10).default([]),
  cropNames: z.array(z.string().trim().max(40)).max(10).default([]),
  published: z.boolean().optional().default(true),
});

export const profitabilityCompareSchema = z.object({
  areaAcres: z.number().positive().max(10000),
  soilType: soilTypeSchema,
  irrigationMethod: irrigationMethodSchema,
  cropNames: z.array(z.string()).min(2).max(8),
  priority: z.enum(['profit', 'water_saving', 'low_investment', 'short_duration']).default('profit'),
  priceOverrides: z.record(z.string(), z.number().positive()).optional(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().optional(),
  sortBy: z.string().trim().optional(),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});
