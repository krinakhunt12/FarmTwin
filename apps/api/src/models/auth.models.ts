import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { SupportedLanguage, UserRole } from '@farmtwin/shared-types';

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  language: SupportedLanguage;
  phone?: string;
  region?: string;
  emailVerified: boolean;
  emailVerificationToken?: string;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  isActive: boolean;
  notificationPrefs: {
    inApp: boolean;
    email: boolean;
    criticalOnly: boolean;
  };
  dashboardLayout: string[];
  bookmarkedArticles: Types.ObjectId[];
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['farmer', 'expert', 'admin'], default: 'farmer', index: true },
    language: { type: String, enum: ['en', 'hi', 'gu'], default: 'en' },
    phone: { type: String, trim: true },
    region: { type: String, trim: true, default: 'Gujarat, India' },
    emailVerified: { type: Boolean, default: false },
    emailVerificationToken: { type: String, select: false },
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    isActive: { type: Boolean, default: true },
    notificationPrefs: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: false },
      criticalOnly: { type: Boolean, default: false },
    },
    dashboardLayout: {
      type: [String],
      default: ['overview', 'moisture', 'weather', 'growth', 'water', 'expenses', 'yield', 'recommendations'],
    },
    bookmarkedArticles: [{ type: Schema.Types.ObjectId, ref: 'KnowledgeArticle' }],
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', userSchema);

export interface IRefreshToken extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  familyId: string;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: Date;
  revokedAt?: Date;
  replacedByTokenHash?: string;
  createdAt: Date;
}

const refreshTokenSchema = new Schema<IRefreshToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    familyId: { type: String, required: true, index: true },
    userAgent: { type: String },
    ipAddress: { type: String },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revokedAt: { type: Date },
    replacedByTokenHash: { type: String },
  },
  { timestamps: true }
);

export const RefreshToken = mongoose.model<IRefreshToken>('RefreshToken', refreshTokenSchema);
