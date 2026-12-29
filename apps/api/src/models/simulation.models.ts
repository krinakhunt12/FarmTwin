import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type {
  IrrigationMethod,
  PlantingSeason,
  ScenarioComparisonResult,
  SensorStatus,
  SensorType,
  WhatIfParameters,
} from '@farmtwin/shared-types';
import { env } from '../config/env';

export interface ISensor extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  name: string;
  type: SensorType;
  unit: string;
  positionX: number;
  positionY: number;
  status: SensorStatus;
  minLimit: number;
  maxLimit: number;
  lastValue: number;
  lastReadingAt?: Date;
  faultInjection: boolean;
  isSimulated: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const sensorSchema = new Schema<ISensor>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: [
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
      ],
      required: true,
    },
    unit: { type: String, required: true },
    positionX: { type: Number, default: 50, min: 0, max: 100 },
    positionY: { type: Number, default: 50, min: 0, max: 100 },
    status: { type: String, enum: ['online', 'warning', 'faulty', 'offline'], default: 'online' },
    minLimit: { type: Number, default: 0 },
    maxLimit: { type: Number, default: 100 },
    lastValue: { type: Number, default: 0 },
    lastReadingAt: { type: Date },
    faultInjection: { type: Boolean, default: false },
    isSimulated: { type: Boolean, default: true },
  },
  { timestamps: true }
);

sensorSchema.index({ farmId: 1, type: 1 });

export const Sensor = mongoose.model<ISensor>('Sensor', sensorSchema);

export interface ISensorReading extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  sensorId?: Types.ObjectId | null;
  soilMoisture: number;
  soilTemperature: number;
  airTemperature: number;
  humidity: number;
  soilPh: number;
  nitrogen: number;
  phosphorus: number;
  potassium: number;
  lightIntensity: number;
  rainfall: number;
  waterTankLevel: number;
  waterFlow: number;
  evapotranspirationMm: number;
  waterloggingRisk: number;
  simulated: boolean;
  timestamp: Date;
}

const sensorReadingSchema = new Schema<ISensorReading>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    sensorId: { type: Schema.Types.ObjectId, ref: 'Sensor', default: null },
    soilMoisture: { type: Number, required: true },
    soilTemperature: { type: Number, required: true },
    airTemperature: { type: Number, required: true },
    humidity: { type: Number, required: true },
    soilPh: { type: Number, required: true },
    nitrogen: { type: Number, required: true },
    phosphorus: { type: Number, required: true },
    potassium: { type: Number, required: true },
    lightIntensity: { type: Number, required: true },
    rainfall: { type: Number, required: true },
    waterTankLevel: { type: Number, required: true },
    waterFlow: { type: Number, required: true },
    evapotranspirationMm: { type: Number, default: 4 },
    waterloggingRisk: { type: Number, default: 0 },
    simulated: { type: Boolean, default: true },
    timestamp: { type: Date, default: Date.now, required: true },
  },
  {
    versionKey: false,
    // MongoDB time-series collection; readings expire after the retention window.
    timeseries: { timeField: 'timestamp', metaField: 'farmId', granularity: 'minutes' },
    expireAfterSeconds: env.retentionDays * 86400,
  }
);

sensorReadingSchema.index({ farmId: 1, timestamp: -1 });
sensorReadingSchema.index({ plotId: 1, timestamp: -1 });

export const SensorReading = mongoose.model<ISensorReading>('SensorReading', sensorReadingSchema);

export interface ISimulation extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  userId: Types.ObjectId;
  status: 'running' | 'paused' | 'completed';
  seed: string;
  speedMultiplier: number;
  intervalMs: number;
  season: PlantingSeason;
  simulateRainfall: boolean;
  simulatedHour: number;
  tickCount: number;
  simulatedHoursTotal: number;
  startedAt: Date;
  lastTickAt?: Date;
  pausedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const simulationSchema = new Schema<ISimulation>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['running', 'paused', 'completed'], default: 'paused' },
    seed: { type: String, default: 'farmtwin-2026' },
    speedMultiplier: { type: Number, default: 1 },
    intervalMs: { type: Number, default: 8000 },
    season: { type: String, enum: ['kharif', 'rabi', 'zaid', 'annual'], default: 'kharif' },
    simulateRainfall: { type: Boolean, default: false },
    simulatedHour: { type: Number, default: 9 },
    tickCount: { type: Number, default: 0 },
    simulatedHoursTotal: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    lastTickAt: { type: Date },
    pausedAt: { type: Date },
  },
  { timestamps: true }
);

export const Simulation = mongoose.model<ISimulation>('Simulation', simulationSchema);

export interface ISimulationScenario extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  ownerId: Types.ObjectId;
  name: string;
  description?: string;
  parameters: WhatIfParameters;
  comparison?: ScenarioComparisonResult;
  createdAt: Date;
  updatedAt: Date;
}

const simulationScenarioSchema = new Schema<ISimulationScenario>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 400 },
    parameters: { type: Schema.Types.Mixed, required: true },
    comparison: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

export const SimulationScenario = mongoose.model<ISimulationScenario>('SimulationScenario', simulationScenarioSchema);

export interface ISimulationSnapshot extends Document {
  _id: Types.ObjectId;
  simulationId: Types.ObjectId;
  farmId: Types.ObjectId;
  tick: number;
  summary: Record<string, unknown>;
  createdAt: Date;
}

const simulationSnapshotSchema = new Schema<ISimulationSnapshot>(
  {
    simulationId: { type: Schema.Types.ObjectId, ref: 'Simulation', required: true, index: true },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    tick: { type: Number, required: true },
    summary: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

export const SimulationSnapshot = mongoose.model<ISimulationSnapshot>('SimulationSnapshot', simulationSnapshotSchema);

export interface IIrrigationSchedule extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId: Types.ObjectId;
  method: IrrigationMethod;
  scheduledAt: Date;
  durationMinutes: number;
  volumeLiters: number;
  isAutomatic: boolean;
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'skipped';
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const irrigationScheduleSchema = new Schema<IIrrigationSchedule>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', required: true, index: true },
    method: { type: String, enum: ['drip', 'sprinkler', 'flood', 'manual'], required: true },
    scheduledAt: { type: Date, required: true, index: true },
    durationMinutes: { type: Number, required: true, min: 5 },
    volumeLiters: { type: Number, required: true, min: 1 },
    isAutomatic: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['scheduled', 'in_progress', 'completed', 'cancelled', 'skipped'],
      default: 'scheduled',
    },
    notes: { type: String },
  },
  { timestamps: true }
);

export const IrrigationSchedule = mongoose.model<IIrrigationSchedule>('IrrigationSchedule', irrigationScheduleSchema);

export interface IIrrigationLog extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId: Types.ObjectId;
  method: IrrigationMethod;
  volumeLiters: number;
  durationMinutes: number;
  moistureBefore: number;
  moistureAfter: number;
  source: 'manual' | 'automatic' | 'scheduled';
  executedAt: Date;
}

const irrigationLogSchema = new Schema<IIrrigationLog>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', required: true },
    method: { type: String, enum: ['drip', 'sprinkler', 'flood', 'manual'], required: true },
    volumeLiters: { type: Number, required: true },
    durationMinutes: { type: Number, required: true },
    moistureBefore: { type: Number, required: true },
    moistureAfter: { type: Number, required: true },
    source: { type: String, enum: ['manual', 'automatic', 'scheduled'], default: 'manual' },
    executedAt: { type: Date, default: Date.now, index: true },
  },
  { versionKey: false }
);

export const IrrigationLog = mongoose.model<IIrrigationLog>('IrrigationLog', irrigationLogSchema);
