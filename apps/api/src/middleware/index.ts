import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { ZodError, type ZodTypeAny } from 'zod';
import type { UserRole } from '@farmtwin/shared-types';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { AuditLog, Farm, User } from '../models';
import { ApiError } from '../utils/http';
import { verifyAccessToken, type AccessTokenPayload } from '../utils/tokens';

declare global {
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
      farmDoc?: InstanceType<typeof Farm>;
    }
  }
}

/**
 * Verifies the token and re-reads the account, so deactivation and role changes
 * take effect immediately instead of when the token expires.
 */
export async function currentIdentity(token: string): Promise<AccessTokenPayload> {
  const payload = verifyAccessToken(token);
  const user = await User.findById(payload.sub).select('role name email isActive').lean();
  if (!user || !user.isActive) throw ApiError.unauthorized('Account unavailable');
  return { ...payload, role: user.role, name: user.name, email: user.email };
}

/** Cookie-authenticated endpoints accept browser requests only from configured origins. */
export function requireTrustedOrigin(req: Request, _res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin && !env.corsOrigins.includes(origin)) return next(ApiError.forbidden('Untrusted request origin'));
  next();
}

export function sanitizeValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(val as Record<string, unknown>)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = sanitizeValue(value);
    }
    return out;
  }
  return val;
}

export function noSqlSanitizer(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') req.body = sanitizeValue(req.body);
  if (req.params && typeof req.params === 'object') {
    for (const k of Object.keys(req.params)) {
      if (k.startsWith('$')) delete req.params[k];
    }
  }
  next();
}

export function validate(schema: ZodTypeAny, source: 'body' | 'query' | 'params' = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      return next(
        ApiError.badRequest(
          'Validation failed',
          parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
        )
      );
    }
    (req as unknown as Record<string, unknown>)[source] = parsed.data;
    next();
  };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(ApiError.unauthorized('Missing or malformed Authorization header'));
  }
  const token = authHeader.slice(7).trim();
  try {
    req.user = await currentIdentity(token);
    next();
  } catch {
    next(ApiError.unauthorized('Access token invalid or expired'));
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      req.user = await currentIdentity(authHeader.slice(7).trim());
    } catch {
      // ignore invalid optional token
    }
  }
  next();
}

export function authorize(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden(`Requires one of roles: ${roles.join(', ')}`));
    }
    next();
  };
}

/** Ensures caller owns the farm, is explicitly shared on it, or is an administrator. */
export async function canAccessFarm(
  farmId: string,
  user: AccessTokenPayload,
  requireWrite = false
): Promise<InstanceType<typeof Farm>> {
  const farm = await Farm.findById(farmId);
  if (!farm) throw ApiError.notFound('Farm not found');

  if (user.role === 'admin') return farm;
  if (farm.ownerId.toString() === user.sub) return farm;

  const share = farm.sharedWith.find((s) => s.userId.toString() === user.sub);
  if (share) {
    if (!requireWrite || share.permission === 'edit') return farm;
  }

  throw ApiError.forbidden('You do not have permission to access this farm');
}

export function requireFarmAccess(paramName = 'farmId', requireWrite = false) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) return next(ApiError.unauthorized());
      const farmId = (req.params[paramName] ?? req.body?.farmId ?? req.query?.farmId) as string | undefined;
      if (!farmId) return next(ApiError.badRequest('farmId is required'));
      req.farmDoc = await canAccessFarm(farmId, req.user, requireWrite);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Overridable so a browser test run, which shares one address, is not throttled.
  max: Number(process.env.API_RATE_LIMIT) || (env.isTest ? 5000 : 600),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 1000 : 35,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please wait before retrying.' },
  },
});

export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 1000 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many session refreshes.' } },
});

export function ensureUploadDir(): void {
  if (!fs.existsSync(env.uploadDir)) {
    fs.mkdirSync(env.uploadDir, { recursive: true });
  }
}

export const receiptUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureUploadDir();
      cb(null, env.uploadDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, `receipt-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
    },
  }),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new ApiError(400, 'INVALID_FILE', 'Only PNG, JPEG, WEBP, and PDF receipts are allowed.'));
  },
});

export async function writeAuditLog(
  req: Request | null,
  action: string,
  resourceType: string,
  resourceId?: string,
  details?: Record<string, unknown>
): Promise<void> {
  try {
    await AuditLog.create({
      actorId: req?.user?.sub ?? null,
      actorEmail: req?.user?.email,
      actorRole: req?.user?.role,
      action,
      resourceType,
      resourceId,
      ipAddress: req?.ip,
      details,
    });
  } catch (err) {
    logger.warn('Failed to write audit log', { err: String(err) });
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(ApiError.notFound(`Endpoint ${req.method} ${req.originalUrl} not found`));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }

  const anyErr = err as { name?: string; code?: number; message?: string };
  if (anyErr?.code === 16755) {
    res.status(400).json({ success: false, error: { code: 'BAD_GEOMETRY', message: 'The shape crosses itself. Draw the corners in order.' } });
    return;
  }
  if (anyErr?.name === 'CastError') {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_ID', message: 'Invalid resource identifier' },
    });
    return;
  }
  if (anyErr?.name === 'VersionError') {
    res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'This record changed while you were editing it. Reload and try again.' } });
    return;
  }
  if (anyErr?.code === 11000) {
    res.status(409).json({
      success: false,
      error: { code: 'DUPLICATE_KEY', message: 'A record with that unique value already exists' },
    });
    return;
  }

  logger.error('Unhandled API error', {
    path: req.originalUrl,
    method: req.method,
    error: anyErr?.message ?? String(err),
  });

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: env.isProd ? 'An unexpected server error occurred' : (anyErr?.message ?? 'Internal server error'),
    },
  });
}
