import type { Request } from 'express';
import type { AccessTokenPayload } from './tokens';
import { buildPaginationMeta } from './http';

/** Farms a user may see: their own and those explicitly shared with them. Admins see all. */
export function farmScope(user: AccessTokenPayload): Record<string, unknown> {
  return user.role === 'admin' ? {} : { $or: [{ ownerId: user.sub }, { 'sharedWith.userId': user.sub }] };
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function searchRegex(value: unknown): RegExp | null {
  return typeof value === 'string' && value.trim()
    ? new RegExp(escapeRegex(value.trim().slice(0, 80)), 'i')
    : null;
}

export function pageParams(req: Request, defaultLimit = 100) {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit)) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit, meta: (total: number) => buildPaginationMeta(total, page, limit) };
}
