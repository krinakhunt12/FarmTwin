/**
 * Shared layer for farm-owned records: every read and write is checked against farm
 * access, references must belong to the same farm, and farm deletion cascades.
 */
import { Router } from 'express';
import mongoose, { Schema, type Model, type SchemaDefinition } from 'mongoose';
import { z } from 'zod';
import { authenticate, canAccessFarm } from '../middleware';
import { Expense, FarmPlot, type Farm } from '../models';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { pageParams, searchRegex } from '../utils/query';
import type { AccessTokenPayload } from '../utils/tokens';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Doc = any;
export type FarmModel = Model<any>;

export const farmScopedModels: FarmModel[] = [];

export function farmModel(name: string, definition: SchemaDefinition, indexes: Array<[Record<string, 1 | -1>, object?]> = [], options: object = {}): FarmModel {
  const schema = new Schema(
    { farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true }, createdBy: { type: Schema.Types.ObjectId, ref: 'User' }, ...definition },
    { timestamps: true, optimisticConcurrency: true, ...options }
  );
  schema.index({ farmId: 1, createdAt: -1 });
  indexes.forEach(([fields, opts]) => schema.index(fields, opts));
  const model = mongoose.model(name, schema) as unknown as FarmModel;
  farmScopedModels.push(model);
  return model;
}

export const oid = (ref: string, required = false) => ({ type: Schema.Types.ObjectId, ref, required, default: required ? undefined : null });
export const id = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const optionalId = z.union([id, z.literal(''), z.null()]).optional().transform((v) => (v ? v : null));
export const date = z.coerce.date();
export const money = z.coerce.number().min(0).max(1_000_000_000);

export interface Ctx {
  farm: InstanceType<typeof Farm>;
  user: AccessTokenPayload;
  canEdit: boolean;
}

export async function farmContext(farmId: unknown, user: AccessTokenPayload, write = false): Promise<Ctx> {
  if (typeof farmId !== 'string' || !/^[a-f\d]{24}$/i.test(farmId)) throw ApiError.badRequest('farmId is required');
  const farm = await canAccessFarm(farmId, user, write);
  const canEdit =
    user.role === 'admin' || farm.ownerId.toString() === user.sub ||
    farm.sharedWith.some((s) => s.userId.toString() === user.sub && s.permission === 'edit');
  return { farm, user, canEdit };
}

/** Loads a record and checks the caller's access to its farm. */
export async function ownedDoc(model: FarmModel, docId: string, user: AccessTokenPayload, write = false) {
  if (!/^[a-f\d]{24}$/i.test(docId)) throw ApiError.notFound('Record not found');
  const doc: Doc = await model.findById(docId);
  if (!doc) throw ApiError.notFound('Record not found');
  const ctx = await farmContext(doc.farmId.toString(), user, write);
  return { doc, ctx };
}

export async function assertSameFarm(farmId: unknown, data: Record<string, unknown>, refs: Record<string, FarmModel>) {
  for (const [key, model] of Object.entries(refs)) {
    const values = ([] as unknown[]).concat(data[key] ?? []).filter(Boolean);
    for (const value of values) {
      if (!(await model.exists({ _id: value, farmId }))) throw ApiError.badRequest(`${key} does not belong to this farm`);
    }
  }
}

export async function recordExpense(ctx: Ctx, input: { category: string; amount: number; description: string; date?: Date; cropName?: string }) {
  if (!(input.amount > 0)) return null;
  return Expense.create({
    farmId: ctx.farm._id, ownerId: ctx.farm.ownerId, category: input.category, amount: Math.round(input.amount * 100) / 100,
    description: input.description.slice(0, 300), date: input.date ?? new Date(), cropName: input.cropName,
  } as never);
}

interface ResourceOptions {
  model: FarmModel;
  schema: z.AnyZodObject;
  refs?: Record<string, FarmModel>;
  filters?: string[];
  search?: string[];
  sort?: Record<string, 1 | -1>;
  /** Hide or add fields on the way out. */
  present?: (doc: Doc, ctx: Ctx) => unknown;
  prepare?: (data: Record<string, any>, ctx: Ctx, existing?: Doc) => void | Promise<void>;
  afterCreate?: (doc: Doc, ctx: Ctx, data: Record<string, any>) => Promise<void>;
  afterUpdate?: (doc: Doc, ctx: Ctx, previous: Record<string, any>) => Promise<void>;
  beforeDelete?: (doc: Doc, ctx: Ctx) => Promise<void>;
  /** Routes with fixed paths, registered before the /:id routes. */
  extend?: (router: Router) => void;
}

export function farmResource(o: ResourceOptions): Router {
  const router = Router();
  router.use(authenticate);
  o.extend?.(router);
  const refs: Record<string, FarmModel> = { plotId: FarmPlot as unknown as FarmModel, ...o.refs };
  const out = (doc: Doc, ctx: Ctx) => (o.present ? o.present(doc, ctx) : doc);

  router.get('/', asyncHandler(async (req, res) => {
    const ctx = await farmContext(req.query.farmId, req.user!);
    const filter: Record<string, unknown> = { farmId: ctx.farm._id };
    for (const key of o.filters ?? []) if (typeof req.query[key] === 'string' && req.query[key]) filter[key] = req.query[key];
    const term = searchRegex(req.query.search);
    if (term && o.search) filter.$or = o.search.map((key) => ({ [key]: term }));
    const page = pageParams(req, 100);
    const [docs, total] = await Promise.all([
      o.model.find(filter).sort(o.sort ?? { createdAt: -1 }).skip(page.skip).limit(page.limit),
      o.model.countDocuments(filter),
    ]);
    sendSuccess(res, docs.map((d) => out(d, ctx)), 200, { meta: page.meta(total) });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const ctx = await farmContext(req.body?.farmId, req.user!, true);
    const data = o.schema.parse(req.body) as Record<string, any>;
    await assertSameFarm(ctx.farm._id, data, refs);
    await o.prepare?.(data, ctx);
    const doc = await o.model.create({ ...data, farmId: ctx.farm._id, createdBy: req.user!.sub });
    await o.afterCreate?.(doc, ctx, data);
    sendSuccess(res, out(doc, ctx), 201);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const { doc, ctx } = await ownedDoc(o.model, req.params.id, req.user!);
    sendSuccess(res, out(doc, ctx));
  }));

  router.patch('/:id', asyncHandler(async (req, res) => {
    const { doc, ctx } = await ownedDoc(o.model, req.params.id, req.user!, true);
    // Apply only the fields the client sent, so schema defaults never overwrite stored values.
    const parsed = o.schema.partial().parse(req.body) as Record<string, unknown>;
    const data = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in req.body)) as Record<string, any>;
    await assertSameFarm(ctx.farm._id, data, refs);
    await o.prepare?.(data, ctx, doc);
    const previous = doc.toObject();
    doc.set(data);
    await doc.save();
    await o.afterUpdate?.(doc, ctx, previous);
    sendSuccess(res, out(doc, ctx));
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    const { doc, ctx } = await ownedDoc(o.model, req.params.id, req.user!, true);
    await o.beforeDelete?.(doc, ctx);
    await doc.deleteOne();
    sendSuccess(res, { deleted: true });
  }));

  return router;
}

/** Uses a transaction on replica sets (Atlas); a standalone server has none, so fall back. */
export async function withTransaction<T>(work: (session: mongoose.ClientSession | null) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    if ((err as { code?: number }).code === 20) return work(null);
    throw err;
  } finally {
    await session.endSession();
  }
}
