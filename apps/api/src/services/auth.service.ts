import bcrypt from 'bcryptjs';
import { AREA_TO_ACRES, type AreaUnit, type UserRole } from '@farmtwin/shared-types';
import { env } from '../config/env';
import { Farm, Notification, RefreshToken, Report, User } from '../models';
import { deleteFarmCascade } from './farm.service';
import { ApiError } from '../utils/http';
import {
  generateRandomToken,
  hashToken,
  parseDurationMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/tokens';

export interface SessionMeta {
  userAgent?: string;
  ipAddress?: string;
}

export function sanitizeUser(user: InstanceType<typeof User>) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    language: user.language,
    phone: user.phone,
    region: user.region,
    emailVerified: user.emailVerified,
    isActive: user.isActive,
    notificationPrefs: user.notificationPrefs,
    dashboardLayout: user.dashboardLayout,
    bookmarkedArticles: user.bookmarkedArticles.map((id) => id.toString()),
    createdAt: user.createdAt.toISOString(),
  };
}

export async function issueTokens(user: InstanceType<typeof User>, meta: SessionMeta, existingFamilyId?: string) {
  const accessToken = signAccessToken({
    sub: user._id.toString(),
    email: user.email,
    role: user.role,
    name: user.name,
  });
  const familyId = existingFamilyId ?? generateRandomToken(16);
  const jti = generateRandomToken(16);
  const refreshToken = signRefreshToken({ sub: user._id.toString(), fam: familyId, jti });
  const tokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + parseDurationMs(env.jwtRefreshExpiresIn));

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    familyId,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
    expiresAt,
  });

  return { accessToken, refreshToken, tokenHash, familyId, expiresAt };
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  role?: 'farmer' | 'expert';
  language?: 'en' | 'hi' | 'gu';
  phone?: string;
  region?: string;
}, meta: SessionMeta) {
  const existing = await User.findOne({ email: input.email.toLowerCase() });
  if (existing) throw ApiError.conflict('An account with this email already exists');

  const passwordHash = await bcrypt.hash(input.password, 10);
  const emailVerificationToken = generateRandomToken(24);
  const role: UserRole = input.role === 'expert' ? 'expert' : 'farmer';

  const user = await User.create({
    name: input.name,
    email: input.email.toLowerCase(),
    passwordHash,
    role,
    language: input.language ?? 'en',
    phone: input.phone,
    region: input.region ?? 'Gujarat, India',
    emailVerified: false,
    emailVerificationToken: hashToken(emailVerificationToken),
    lastLoginAt: new Date(),
  });

  const tokens = await issueTokens(user, meta);
  return { user: sanitizeUser(user), tokens, emailVerificationToken };
}

export async function loginUser(email: string, password: string, meta: SessionMeta) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  if (!user) throw ApiError.unauthorized('Invalid email or password');
  if (!user.isActive) throw ApiError.forbidden('Account is deactivated. Contact support.');

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) throw ApiError.unauthorized('Invalid email or password');

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await issueTokens(user, meta);
  return { user: sanitizeUser(user), tokens };
}

export async function rotateRefreshToken(rawToken: string, meta: SessionMeta) {
  let payload;
  try {
    payload = verifyRefreshToken(rawToken);
  } catch {
    throw ApiError.unauthorized('Refresh token invalid or expired');
  }

  const tokenHash = hashToken(rawToken);
  const stored = await RefreshToken.findOne({ tokenHash });
  if (!stored) {
    throw ApiError.unauthorized('Refresh token not recognized');
  }

  if (stored.revokedAt) {
    // Reuse detection: revoke entire token family
    await RefreshToken.updateMany({ familyId: stored.familyId }, { $set: { revokedAt: new Date() } });
    throw ApiError.unauthorized('Refresh token reuse detected. Please log in again.');
  }

  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('User account unavailable');
  }

  const next = await issueTokens(user, meta, stored.familyId);
  stored.revokedAt = new Date();
  stored.replacedByTokenHash = next.tokenHash;
  await stored.save();

  return { user: sanitizeUser(user), tokens: next };
}

export async function revokeRefreshToken(rawToken?: string) {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  await RefreshToken.updateOne({ tokenHash }, { $set: { revokedAt: new Date() } });
}

export async function deleteUserAccount(userId: string) {
  const farms = await Farm.find({ ownerId: userId }).select('_id');
  await deleteFarmCascade(farms.map((f) => f._id));
  await Promise.all([
    RefreshToken.deleteMany({ userId }),
    Notification.deleteMany({ userId }),
    Report.deleteMany({ userId }),
    Farm.updateMany({ 'sharedWith.userId': userId }, { $pull: { sharedWith: { userId } } }),
    User.deleteOne({ _id: userId }),
  ]);
}

export function convertToAcres(area: number, unit: AreaUnit, bighaToAcre = 0.4): number {
  if (unit === 'bigha') return Number((area * bighaToAcre).toFixed(3));
  return Number((area * (AREA_TO_ACRES[unit] ?? 1)).toFixed(3));
}

