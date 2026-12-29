import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type {
  AlertSeverity,
  AlertType,
  ExpenseCategory,
  PlantingSeason,
  RecommendationStatus,
  SupportedLanguage,
  WeatherMode,
  YieldEstimateResult,
} from '@farmtwin/shared-types';

export interface IExpense extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  ownerId: Types.ObjectId;
  cropName?: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  date: Date;
  description: string;
  isRecurring: boolean;
  recurringInterval?: 'weekly' | 'monthly' | 'seasonal';
  receiptPath?: string;
  lastRecurredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const expenseSchema = new Schema<IExpense>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    cropName: { type: String, trim: true },
    category: {
      type: String,
      enum: [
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
      ],
      required: true,
      index: true,
    },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    date: { type: Date, required: true, index: true },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    isRecurring: { type: Boolean, default: false },
    recurringInterval: { type: String, enum: ['weekly', 'monthly', 'seasonal'] },
    receiptPath: { type: String },
    lastRecurredAt: { type: Date },
  },
  { timestamps: true }
);

expenseSchema.index({ farmId: 1, date: -1 });

export const Expense = mongoose.model<IExpense>('Expense', expenseSchema);

export interface IBudget extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  ownerId: Types.ObjectId;
  name: string;
  periodType: 'monthly' | 'seasonal';
  season?: PlantingSeason;
  startDate: Date;
  endDate: Date;
  limitAmount: number;
  categoryLimits: Map<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

const budgetSchema = new Schema<IBudget>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true },
    periodType: { type: String, enum: ['monthly', 'seasonal'], default: 'seasonal' },
    season: { type: String, enum: ['kharif', 'rabi', 'zaid', 'annual'] },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    limitAmount: { type: Number, required: true, min: 0 },
    categoryLimits: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

export const Budget = mongoose.model<IBudget>('Budget', budgetSchema);

export interface IYieldEstimate extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  cropName: string;
  result: YieldEstimateResult;
  createdAt: Date;
}

const yieldEstimateSchema = new Schema<IYieldEstimate>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    cropName: { type: String, required: true },
    result: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

export const YieldEstimate = mongoose.model<IYieldEstimate>('YieldEstimate', yieldEstimateSchema);

export interface IWeatherRecord extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  mode: WeatherMode;
  source: string;
  temperatureC: number;
  humidityPercent: number;
  rainfallMm: number;
  windSpeedKmh: number;
  rainProbabilityPercent: number;
  heatwaveWarning: boolean;
  forecast: Array<{
    date: string;
    tempMinC: number;
    tempMaxC: number;
    rainfallMm: number;
    rainProbabilityPercent: number;
    humidityPercent: number;
  }>;
  recordedAt: Date;
}

const weatherRecordSchema = new Schema<IWeatherRecord>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    mode: { type: String, enum: ['simulated', 'real'], required: true },
    source: { type: String, required: true },
    temperatureC: { type: Number, required: true },
    humidityPercent: { type: Number, required: true },
    rainfallMm: { type: Number, default: 0 },
    windSpeedKmh: { type: Number, default: 10 },
    rainProbabilityPercent: { type: Number, default: 15 },
    heatwaveWarning: { type: Boolean, default: false },
    forecast: [
      {
        date: String,
        tempMinC: Number,
        tempMaxC: Number,
        rainfallMm: Number,
        rainProbabilityPercent: Number,
        humidityPercent: Number,
      },
    ],
    recordedAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 30 * 86400 } },
  },
  { versionKey: false }
);

export const WeatherRecord = mongoose.model<IWeatherRecord>('WeatherRecord', weatherRecordSchema);

export interface IRecommendation extends Document {
  _id: Types.ObjectId;
  farmId: Types.ObjectId;
  plotId?: Types.ObjectId | null;
  authorId?: Types.ObjectId | null;
  ruleId: string;
  title: string;
  explanation: string;
  suggestedAction: string;
  severity: AlertSeverity;
  status: RecommendationStatus;
  supportingValues: Record<string, number | string>;
  source: 'engine' | 'expert';
  createdAt: Date;
  updatedAt: Date;
}

const recommendationSchema = new Schema<IRecommendation>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    ruleId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    explanation: { type: String, required: true },
    suggestedAction: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    status: { type: String, enum: ['active', 'read', 'resolved', 'dismissed'], default: 'active' },
    supportingValues: { type: Schema.Types.Mixed, default: {} },
    source: { type: String, enum: ['engine', 'expert'], default: 'engine' },
  },
  { timestamps: true }
);

recommendationSchema.index({ farmId: 1, ruleId: 1, createdAt: -1 });

export const Recommendation = mongoose.model<IRecommendation>('Recommendation', recommendationSchema);

export interface INotification extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  farmId?: Types.ObjectId | null;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  isRead: boolean;
  dedupeKey?: string;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', default: null },
    type: {
      type: String,
      enum: [
        'low_soil_moisture',
        'high_temperature',
        'abnormal_soil_ph',
        'low_water_tank',
        'sensor_malfunction',
        'crop_stress',
        'irrigation_reminder',
        'budget_exceeded',
        'upcoming_harvest',
        'waterlogging_risk',
        'low_stock',
        'equipment_service',
        'automation',
      ],
      required: true,
    },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    title: { type: String, required: true },
    message: { type: String, required: true },
    isRead: { type: Boolean, default: false, index: true },
    dedupeKey: { type: String, index: true },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86400 });

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);

export interface IKnowledgeArticle extends Document {
  _id: Types.ObjectId;
  authorId?: Types.ObjectId;
  authorName: string;
  title: string;
  summary: string;
  content: string;
  category:
    | 'crop_cultivation'
    | 'soil_management'
    | 'irrigation'
    | 'sustainable_farming'
    | 'seasonal_planning'
    | 'agtech'
    | 'budgeting';
  language: SupportedLanguage;
  tags: string[];
  cropNames: string[];
  published: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const knowledgeArticleSchema = new Schema<IKnowledgeArticle>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User' },
    authorName: { type: String, default: 'FarmTwin Agronomy Team' },
    title: { type: String, required: true, trim: true },
    summary: { type: String, required: true, trim: true },
    content: { type: String, required: true },
    category: {
      type: String,
      enum: [
        'crop_cultivation',
        'soil_management',
        'irrigation',
        'sustainable_farming',
        'seasonal_planning',
        'agtech',
        'budgeting',
      ],
      required: true,
      index: true,
    },
    language: { type: String, enum: ['en', 'hi', 'gu'], default: 'en', index: true },
    tags: [{ type: String }],
    cropNames: [{ type: String }],
    published: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const KnowledgeArticle = mongoose.model<IKnowledgeArticle>('KnowledgeArticle', knowledgeArticleSchema);

export interface IReport extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  farmId: Types.ObjectId;
  type:
    | 'farm_health'
    | 'soil_condition'
    | 'crop_growth'
    | 'irrigation'
    | 'expenses'
    | 'yield_estimation'
    | 'scenario_comparison'
    | 'seasonal_performance';
  format: 'pdf' | 'csv';
  title: string;
  summary: string;
  createdAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true },
    type: { type: String, required: true },
    format: { type: String, enum: ['pdf', 'csv'], required: true },
    title: { type: String, required: true },
    summary: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Report = mongoose.model<IReport>('Report', reportSchema);

export interface IAuditLog extends Document {
  _id: Types.ObjectId;
  actorId?: Types.ObjectId | null;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorEmail: { type: String },
    actorRole: { type: String },
    action: { type: String, required: true, index: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    ipAddress: { type: String },
    details: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

// Audit entries are kept for one year; weather snapshots for 30 days.
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 86400 });
weatherRecordSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 });

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', auditLogSchema);

export interface IPlatformSettings extends Document {
  key: string;
  alertCooldownMinutes: number;
  evaporationFactor: number;
  cropUptakeFactor: number;
  rainChanceFactor: number;
  heatAlertMarginC: number;
}

const platformSettingsSchema = new Schema<IPlatformSettings>(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    alertCooldownMinutes: { type: Number, default: 30, min: 1, max: 1440 },
    evaporationFactor: { type: Number, default: 1, min: 0.2, max: 3 },
    cropUptakeFactor: { type: Number, default: 1, min: 0.2, max: 3 },
    rainChanceFactor: { type: Number, default: 1, min: 0, max: 5 },
    heatAlertMarginC: { type: Number, default: 5, min: 0, max: 15 },
  },
  { timestamps: true }
);

export const PlatformSettings = mongoose.model<IPlatformSettings>('PlatformSettings', platformSettingsSchema);
