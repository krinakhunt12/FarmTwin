/** Invitations, expiring read-only links, comments and collaboration history. */
import crypto from 'node:crypto';
import { Router } from 'express';
import { Schema } from 'mongoose';
import { z } from 'zod';
import { authenticate } from '../middleware';
import { Farm, FarmPlot, User } from '../models';
import { sendMail } from '../services/mail.service';
import { emitFarmEvent } from '../sockets';
import { env } from '../config/env';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { farmContext, farmModel, id, optionalId, ownedDoc, type Ctx, type Doc } from './core';
import { DisasterScenario } from './simulations';

const DAY = 86_400_000;
export const FarmInvitation = farmModel('FarmInvitation', {
  email: String, permission: String, token: String, expiresAt: Date, status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending' },
}, [[{ token: 1 }, { unique: true }], [{ email: 1, status: 1 }]]);
export const ShareLink = farmModel('ShareLink', {
  label: String, token: String, plotIds: [Schema.Types.ObjectId], includeScenarios: Boolean, expiresAt: Date, revoked: { type: Boolean, default: false },
}, [[{ token: 1 }, { unique: true }]]);
export const FarmComment = farmModel('FarmComment', {
  plotId: { type: Schema.Types.ObjectId, default: null }, authorId: Schema.Types.ObjectId, authorName: String, authorRole: String,
  kind: { type: String, enum: ['comment', 'annotation'] }, body: String,
});
export const CollabActivity = farmModel('CollabActivity', { actorName: String, action: String, detail: String });

const log = (farmId: unknown, actorName: string | undefined, action: string, detail = '') => CollabActivity.create({ farmId, actorName: actorName ?? 'Unknown', action, detail });
const token = () => crypto.randomBytes(24).toString('base64url');
const isOwner = (ctx: Ctx) => ctx.user.role === 'admin' || ctx.farm.ownerId.toString() === ctx.user.sub;
const ownerOnly = (ctx: Ctx) => { if (!isOwner(ctx)) throw ApiError.forbidden('Only the farm owner can manage access'); };
const canComment = (ctx: Ctx) => ctx.canEdit || ctx.farm.sharedWith.some((s) => s.userId.toString() === ctx.user.sub && s.permission === 'comment');

export const sharingRouter = Router();
sharingRouter.use(authenticate);

sharingRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const farmId = ctx.farm._id;
  const owner = isOwner(ctx);
  const [comments, activity, invitations, links, members] = await Promise.all([
    FarmComment.find({ farmId }).sort({ createdAt: -1 }).limit(100),
    CollabActivity.find({ farmId }).sort({ createdAt: -1 }).limit(100),
    owner ? FarmInvitation.find({ farmId }).sort({ createdAt: -1 }).limit(50) : [],
    owner ? ShareLink.find({ farmId }).sort({ createdAt: -1 }).limit(50) : [],
    owner ? User.find({ _id: { $in: ctx.farm.sharedWith.map((s) => s.userId) } }).select('name role') : [],
  ]);
  sendSuccess(res, {
    isOwner: owner, canComment: canComment(ctx), comments, activity, invitations, links,
    members: owner ? ctx.farm.sharedWith.map((s) => { const u = members.find((m) => m._id.equals(s.userId)); return { userId: s.userId, permission: s.permission, name: u?.name, role: u?.role }; }) : [],
  });
}));

sharingRouter.post('/invitations', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!);
  ownerOnly(ctx);
  const body = z.object({ email: z.string().trim().email().toLowerCase(), permission: z.enum(['view', 'comment', 'edit']), expiresInDays: z.number().int().min(1).max(30).default(7) }).parse(req.body);
  await FarmInvitation.updateMany({ farmId: ctx.farm._id, email: body.email, status: 'pending' }, { $set: { status: 'revoked' } });
  const doc: Doc = await FarmInvitation.create({ farmId: ctx.farm._id, createdBy: req.user!.sub, email: body.email, permission: body.permission, token: token(), expiresAt: new Date(Date.now() + body.expiresInDays * DAY) });
  void sendMail(body.email, `Invitation to view ${ctx.farm.name} on FarmTwin`, `Sign in with this email address and open ${env.clientUrl}/collaborate to accept.`);
  await log(ctx.farm._id, req.user!.name, 'Invited a collaborator', body.permission);
  sendSuccess(res, doc, 201);
}));

/** Invitations are matched to the signed-in account's own email, so a forwarded link is useless. */
sharingRouter.get('/invitations/mine', asyncHandler(async (req, res) => {
  const rows: Doc[] = await FarmInvitation.find({ email: req.user!.email, status: 'pending', expiresAt: { $gt: new Date() } });
  const farms = await Farm.find({ _id: { $in: rows.map((r) => r.farmId) } }).select('name');
  sendSuccess(res, rows.map((r) => ({ _id: r._id, permission: r.permission, expiresAt: r.expiresAt, farmName: farms.find((f) => f._id.equals(r.farmId))?.name })));
}));
sharingRouter.post('/invitations/:id/accept', asyncHandler(async (req, res) => {
  // Email ownership must be proven before an invitation grants access.
  const user = await User.findById(req.user!.sub);
  if (env.isProd && !user?.emailVerified) throw ApiError.forbidden('Verify your email address before accepting');
  const doc: Doc = await FarmInvitation.findOneAndUpdate({ _id: id.parse(req.params.id), email: req.user!.email, status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'accepted' } }, { new: true });
  if (!doc) throw ApiError.notFound('Invitation not available');
  const farm = await Farm.findById(doc.farmId);
  if (!farm) throw ApiError.notFound('Farm not found');
  if (farm.ownerId.toString() !== req.user!.sub) {
    farm.sharedWith = farm.sharedWith.filter((s) => s.userId.toString() !== req.user!.sub);
    farm.sharedWith.push({ userId: req.user!.sub as never, permission: doc.permission });
    await farm.save();
  }
  await log(farm._id, req.user!.name, 'Accepted an invitation', doc.permission);
  sendSuccess(res, { farmId: farm.id });
}));
sharingRouter.delete('/invitations/:id', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(FarmInvitation, req.params.id, req.user!);
  ownerOnly(ctx);
  doc.status = 'revoked';
  await doc.save();
  await log(ctx.farm._id, req.user!.name, 'Revoked an invitation');
  sendSuccess(res, doc);
}));

sharingRouter.post('/links', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!);
  ownerOnly(ctx);
  const body = z.object({ label: z.string().trim().min(2).max(80), plotIds: z.array(id).max(100).default([]), includeScenarios: z.boolean().default(false), expiresInDays: z.number().int().min(1).max(90).default(7) }).parse(req.body);
  if (body.plotIds.length && (await FarmPlot.countDocuments({ _id: { $in: body.plotIds }, farmId: ctx.farm._id })) !== body.plotIds.length) throw ApiError.badRequest('A plot does not belong to this farm');
  const doc = await ShareLink.create({ farmId: ctx.farm._id, createdBy: req.user!.sub, label: body.label, plotIds: body.plotIds, includeScenarios: body.includeScenarios, token: token(), expiresAt: new Date(Date.now() + body.expiresInDays * DAY) });
  await log(ctx.farm._id, req.user!.name, 'Created a read-only link', body.label);
  sendSuccess(res, doc, 201);
}));
sharingRouter.delete('/links/:id', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(ShareLink, req.params.id, req.user!);
  ownerOnly(ctx);
  doc.revoked = true;
  await doc.save();
  await log(ctx.farm._id, req.user!.name, 'Revoked a read-only link', doc.label);
  sendSuccess(res, doc);
}));

sharingRouter.post('/comments', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!);
  if (!canComment(ctx)) throw ApiError.forbidden('Your access is view only');
  const body = z.object({ body: z.string().trim().min(1).max(2000), plotId: optionalId, kind: z.enum(['comment', 'annotation']).default('comment') }).parse(req.body);
  if (body.kind === 'annotation' && req.user!.role === 'farmer') throw ApiError.forbidden('Annotations are for agricultural experts');
  if (body.plotId && !(await FarmPlot.exists({ _id: body.plotId, farmId: ctx.farm._id }))) throw ApiError.badRequest('plotId does not belong to this farm');
  const doc = await FarmComment.create({ ...body, farmId: ctx.farm._id, createdBy: req.user!.sub, authorId: req.user!.sub, authorName: req.user!.name, authorRole: req.user!.role });
  await log(ctx.farm._id, req.user!.name, body.kind === 'annotation' ? 'Added an expert annotation' : 'Commented');
  emitFarmEvent(ctx.farm.id, 'farm:updated', { farmId: ctx.farm.id, updatedAt: new Date().toISOString() });
  sendSuccess(res, doc, 201);
}));
sharingRouter.delete('/comments/:id', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(FarmComment, req.params.id, req.user!);
  if (!isOwner(ctx) && String(doc.authorId) !== req.user!.sub) throw ApiError.forbidden('Only the author or owner can delete this');
  await doc.deleteOne();
  sendSuccess(res, { deleted: true });
}));

export const publicShareRouter = Router();
publicShareRouter.get('/:token', asyncHandler(async (req, res) => {
  const link: Doc = await ShareLink.findOne({ token: String(req.params.token).slice(0, 64), revoked: false, expiresAt: { $gt: new Date() } });
  const farm = link && (await Farm.findById(link.farmId));
  if (!farm) throw ApiError.notFound('This link is not available');
  const plots = await FarmPlot.find({ farmId: farm._id, ...(link.plotIds.length ? { _id: { $in: link.plotIds } } : {}) });
  const scenarios: Doc[] = link.includeScenarios ? await DisasterScenario.find({ farmId: farm._id }).sort({ createdAt: -1 }).limit(5) : [];
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, {
    label: link.label, expiresAt: link.expiresAt, farm: { name: farm.name, state: farm.state },
    plots: plots.map((p) => ({ name: p.name, cropName: p.cropName, areaAcres: p.areaInAcres, growthPercent: p.growthPercent, soilMoisture: p.soilMoisture, stressScore: p.stressScore, health: p.healthStatus, estimatedYieldKg: p.estimatedYieldKg })),
    // Scenario totals cover the whole farm, so they are omitted from plot-limited links.
    scenarios: link.plotIds.length ? [] : scenarios.map((s) => ({ name: s.name, type: s.type, baselineYieldKg: s.result.baseline.yieldKg, scenarioYieldKg: s.result.disaster.yieldKg })),
  });
}));

export const sharingRoutes: Array<[string, Router]> = [['/collaboration', sharingRouter], ['/public/shares', publicShareRouter]];
