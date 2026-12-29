import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type {
  AreaUnit,
  FarmAssetItem,
  GrowthStageName,
  IrrigationMethod,
  PlantingSeason,
  SoilType,
} from '@farmtwin/shared-types';

export interface IFarm extends Document {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  sharedWith: Array<{ userId: Types.ObjectId; permission: 'view' | 'comment' | 'edit' }>;
  name: string;
  location: string;
  district?: string;
  state: string;
  coordinates?: { lat: number; lng: number };
  totalArea: number;
  areaUnit: AreaUnit;
  bighaToAcre: number;
  areaInAcres: number;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  waterTankCapacityLiters: number;
  currentTankLevelPercent: number;
  gridCols: number;
  gridRows: number;
  assets: FarmAssetItem[];
  isDemoData: boolean;
  boundary: Array<{ x: number; y: number }>;
  autoIrrigation: boolean;
  benchmarkOptIn: boolean;
  priceOverrides: Map<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

const farmAssetSchema = new Schema<FarmAssetItem>(
  {
    id: { type: String, required: true },
    type: { type: String, enum: ['sensor', 'water_tank', 'pipeline', 'equipment', 'pump'], required: true },
    label: { type: String, required: true },
    x: { type: Number, required: true, min: 0, max: 100 },
    y: { type: Number, required: true, min: 0, max: 100 },
    sensorType: { type: String },
    capacityLiters: { type: Number },
    status: { type: String, enum: ['online', 'warning', 'faulty', 'offline'], default: 'online' },
    linkedPlotId: { type: String },
  },
  { _id: false }
);

const farmSchema = new Schema<IFarm>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sharedWith: [
      {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        permission: { type: String, enum: ['view', 'comment', 'edit'], default: 'view' },
      },
    ],
    name: { type: String, required: true, trim: true, maxlength: 100 },
    location: { type: String, required: true, trim: true, maxlength: 160 },
    district: { type: String, trim: true },
    state: { type: String, default: 'Gujarat', trim: true },
    coordinates: {
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
    },
    totalArea: { type: Number, required: true, min: 0.1 },
    areaUnit: { type: String, enum: ['acre', 'hectare', 'bigha'], default: 'acre' },
    bighaToAcre: { type: Number, default: 0.4, min: 0.1, max: 2 },
    areaInAcres: { type: Number, required: true, min: 0.1 },
    soilType: {
      type: String,
      enum: ['black_cotton', 'alluvial', 'sandy_loam', 'red_loam', 'clay_loam', 'sandy', 'saline'],
      default: 'black_cotton',
    },
    irrigationMethod: { type: String, enum: ['drip', 'sprinkler', 'flood', 'manual'], default: 'drip' },
    waterTankCapacityLiters: { type: Number, default: 50000, min: 1000 },
    currentTankLevelPercent: { type: Number, default: 74, min: 0, max: 100 },
    gridCols: { type: Number, default: 6, min: 2, max: 12 },
    gridRows: { type: Number, default: 4, min: 2, max: 12 },
    assets: { type: [farmAssetSchema], default: [] },
    isDemoData: { type: Boolean, default: false },
    boundary: { type: [new Schema({ x: Number, y: Number }, { _id: false })], default: [] },
    autoIrrigation: { type: Boolean, default: false },
    benchmarkOptIn: { type: Boolean, default: false },
    priceOverrides: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

farmSchema.index({ ownerId: 1, createdAt: -1 });
farmSchema.index({ 'sharedWith.userId': 1 });

export const Farm = mongoose.model<IFarm>('Farm', farmSchema);

export interface IFarmPlot extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  name: string;
  cropId?: Types.ObjectId | null;
  cropName: string;
  area: number;
  areaUnit: AreaUnit;
  areaInAcres: number;
  soilType: SoilType;
  irrigationMethod: IrrigationMethod;
  gridX: number;
  gridY: number;
  gridW: number;
  gridH: number;
  plantedDate?: Date;
  growthPercent: number;
  growthStage: GrowthStageName;
  stressScore: number;
  soilMoisture: number;
  soilPh: number;
  soilTemperature: number;
  nitrogen: number;
  phosphorus: number;
  potassium: number;
  healthStatus: 'optimal' | 'moderate' | 'stressed' | 'critical';
  estimatedYieldKg: number;
  lastIrrigatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const farmPlotSchema = new Schema<IFarmPlot>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    cropId: { type: Schema.Types.ObjectId, ref: 'Crop', default: null },
    cropName: { type: String, default: 'Groundnut', trim: true },
    area: { type: Number, required: true, min: 0.05 },
    areaUnit: { type: String, enum: ['acre', 'hectare', 'bigha'], default: 'acre' },
    areaInAcres: { type: Number, required: true, min: 0.05 },
    soilType: {
      type: String,
      enum: ['black_cotton', 'alluvial', 'sandy_loam', 'red_loam', 'clay_loam', 'sandy', 'saline'],
      default: 'black_cotton',
    },
    irrigationMethod: { type: String, enum: ['drip', 'sprinkler', 'flood', 'manual'], default: 'drip' },
    gridX: { type: Number, default: 0, min: 0 },
    gridY: { type: Number, default: 0, min: 0 },
    gridW: { type: Number, default: 1, min: 1 },
    gridH: { type: Number, default: 1, min: 1 },
    plantedDate: { type: Date },
    growthPercent: { type: Number, default: 18, min: 0, max: 100 },
    growthStage: {
      type: String,
      enum: [
        'land_preparation',
        'sowing',
        'germination',
        'vegetative',
        'flowering',
        'crop_development',
        'maturity',
        'harvesting',
      ],
      default: 'germination',
    },
    stressScore: { type: Number, default: 14, min: 0, max: 100 },
    soilMoisture: { type: Number, default: 54, min: 0, max: 100 },
    soilPh: { type: Number, default: 6.8, min: 3.5, max: 10 },
    soilTemperature: { type: Number, default: 26, min: 0, max: 50 },
    nitrogen: { type: Number, default: 95, min: 0 },
    phosphorus: { type: Number, default: 50, min: 0 },
    potassium: { type: Number, default: 55, min: 0 },
    healthStatus: { type: String, enum: ['optimal', 'moderate', 'stressed', 'critical'], default: 'optimal' },
    estimatedYieldKg: { type: Number, default: 0, min: 0 },
    lastIrrigatedAt: { type: Date },
  },
  { timestamps: true }
);

farmPlotSchema.index({ farmId: 1, name: 1 });

export const FarmPlot = mongoose.model<IFarmPlot>('FarmPlot', farmPlotSchema);

export interface ICrop extends Document {
  _id: Types.ObjectId;
  name: string;
  scientificName: string;
  color: string;
  imageUrl?: string;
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
  createdAt: Date;
  updatedAt: Date;
}

const cropSchema = new Schema<ICrop>(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 60 },
    scientificName: { type: String, required: true, trim: true },
    color: { type: String, default: '#738A52' },
    imageUrl: { type: String },
    suitableSoils: [{ type: String, required: true }],
    seasons: [{ type: String, required: true }],
    growthDurationDays: { type: Number, required: true },
    tempOptimalMin: { type: Number, required: true },
    tempOptimalMax: { type: Number, required: true },
    tempMin: { type: Number, required: true },
    tempMax: { type: Number, required: true },
    moistureOptimalMin: { type: Number, required: true },
    moistureOptimalMax: { type: Number, required: true },
    phOptimalMin: { type: Number, required: true },
    phOptimalMax: { type: Number, required: true },
    waterRequirementMm: { type: Number, required: true },
    nutrientTarget: {
      n: { type: Number, required: true },
      p: { type: Number, required: true },
      k: { type: Number, required: true },
    },
    baselineYieldKgPerAcre: { type: Number, required: true },
    yieldRangeMin: { type: Number, required: true },
    yieldRangeMax: { type: Number, required: true },
    defaultPricePerKgInr: { type: Number, required: true },
    estimatedSeedCostPerAcreInr: { type: Number, default: 2000 },
    estimatedFertilizerCostPerAcreInr: { type: Number, default: 3500 },
    estimatedLabourCostPerAcreInr: { type: Number, default: 6000 },
    commonRisks: [{ type: String }],
    agronomicSourceNote: { type: String, required: true },
  },
  { timestamps: true }
);

export const Crop = mongoose.model<ICrop>('Crop', cropSchema);

export interface ICropCycle extends Document {
  simulatedDays: number;
  startPercent: number;
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId: Types.ObjectId;
  cropId?: Types.ObjectId;
  cropName: string;
  season: PlantingSeason;
  startedAt: Date;
  expectedHarvestAt: Date;
  actualHarvestAt?: Date;
  status: 'active' | 'harvested' | 'failed';
  currentStage: GrowthStageName;
  growthPercent: number;
  stressHistory: Array<{ date: Date; stressScore: number }>;
  createdAt: Date;
  updatedAt: Date;
}

const cropCycleSchema = new Schema<ICropCycle>(
  {
    simulatedDays: { type: Number, default: 0 },
    startPercent: { type: Number, default: 0 },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', required: true, index: true },
    cropId: { type: Schema.Types.ObjectId, ref: 'Crop' },
    cropName: { type: String, required: true },
    season: { type: String, enum: ['kharif', 'rabi', 'zaid', 'annual'], default: 'kharif' },
    startedAt: { type: Date, required: true },
    expectedHarvestAt: { type: Date, required: true },
    actualHarvestAt: { type: Date },
    status: { type: String, enum: ['active', 'harvested', 'failed'], default: 'active' },
    currentStage: { type: String, default: 'sowing' },
    growthPercent: { type: Number, default: 0, min: 0, max: 100 },
    stressHistory: [{ date: Date, stressScore: Number }],
  },
  { timestamps: true }
);

cropCycleSchema.index({ farmId: 1, status: 1 });

export const CropCycle = mongoose.model<ICropCycle>('CropCycle', cropCycleSchema);
