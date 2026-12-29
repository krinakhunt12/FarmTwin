/** Moderated farmer community: profiles, posts, comments, follows, private messages and reports. */
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose, { Schema } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { authenticate, authorize, receiptUpload, writeAuditLog } from '../middleware';
import { User } from '../models';
import { emitUserEvent } from '../sockets';
import { hasAllowedSignature } from '../utils/files';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { pageParams, searchRegex } from '../utils/query';
import { id, type Doc } from './core';

const oid = Schema.Types.ObjectId;
const model = (name: string, def: object, indexes: Array<[Record<string, 1 | -1>, object?]> = []) => {
  const schema = new Schema(def as never, { timestamps: true });
  indexes.forEach(([f, o]) => schema.index(f, o as never));
  return mongoose.model(name, schema) as unknown as mongoose.Model<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
export const FarmerProfile = model('FarmerProfile', {
  userId: { type: oid, required: true, unique: true }, bio: String, crops: [String], region: String,
  visibility: { type: String, enum: ['public', 'followers', 'private'], default: 'public' }, allowMessages: { type: String, enum: ['everyone', 'followers', 'none'], default: 'followers' },
});
export const CommunityPost = model('CommunityPost', {
  authorId: oid, authorName: String, authorRole: String, kind: { type: String, enum: ['post', 'question'] }, group: String, title: String, body: String,
  imageFile: String, likes: [oid], bookmarks: [oid], commentCount: { type: Number, default: 0 }, hidden: { type: Boolean, default: false },
}, [[{ group: 1, createdAt: -1 }], [{ authorId: 1, createdAt: -1 }]]);
export const CommunityComment = model('CommunityComment', { postId: oid, authorId: oid, authorName: String, authorRole: String, body: String, hidden: { type: Boolean, default: false } }, [[{ postId: 1, createdAt: 1 }]]);
export const Follow = model('Follow', { followerId: oid, followeeId: oid }, [[{ followerId: 1, followeeId: 1 }, { unique: true }]]);
export const DirectMessage = model('DirectMessage', { fromId: oid, toId: oid, body: String, readAt: Date }, [[{ fromId: 1, toId: 1, createdAt: -1 }]]);
export const ContentReport = model('ContentReport', { targetType: { type: String, enum: ['post', 'comment'] }, targetId: oid, reporterId: oid, reason: String, status: { type: String, default: 'open' } }, [[{ targetId: 1, reporterId: 1 }, { unique: true }]]);

const AUTO_HIDE_REPORTS = 3;
export const GROUPS = ['General', 'Cotton', 'Wheat', 'Groundnut', 'Rice', 'Vegetables', 'Irrigation', 'Soil', 'Simulation results'];
const writeLimiter = rateLimit({ windowMs: 10 * 60_000, max: env.isTest ? 1000 : 30, keyGenerator: (req) => req.user!.sub, skip: (req) => req.method === 'GET', standardHeaders: true, legacyHeaders: false });

const following = async (userId: string) => (await Follow.find({ followerId: userId })).map((f) => String(f.followeeId));

/** Authors whose posts this viewer may not see because of their profile privacy. */
async function restrictedAuthors(userId: string) {
  const [profiles, mine] = await Promise.all([FarmerProfile.find({ visibility: { $ne: 'public' } }), following(userId)]);
  return profiles.filter((p) => String(p.userId) !== userId && (p.visibility === 'private' || !mine.includes(String(p.userId)))).map((p) => p.userId);
}

async function visiblePost(postId: string, userId: string, admin: boolean) {
  const post: Doc = await CommunityPost.findById(id.parse(postId));
  if (!post) throw ApiError.notFound('Post not found');
  const mine = String(post.authorId) === userId;
  if (!admin && !mine && (post.hidden || (await restrictedAuthors(userId)).some((a) => String(a) === String(post.authorId)))) throw ApiError.notFound('Post not found');
  return post;
}

const presentPost = (p: Doc, userId: string) => {
  const { likes, bookmarks, imageFile, ...rest } = p.toObject();
  return { ...rest, likeCount: likes.length, liked: likes.some((l: unknown) => String(l) === userId), bookmarked: bookmarks.some((l: unknown) => String(l) === userId), hasImage: Boolean(imageFile), mine: String(p.authorId) === userId };
};

export const communityRouter = Router();
communityRouter.use(authenticate, writeLimiter);
communityRouter.get('/groups', (_req, res) => { sendSuccess(res, GROUPS); });

communityRouter.get('/posts', asyncHandler(async (req, res) => {
  const me = req.user!.sub;
  const filter: Record<string, unknown> = { hidden: false, authorId: { $nin: await restrictedAuthors(me) } };
  if (typeof req.query.group === 'string' && req.query.group) filter.group = req.query.group;
  if (req.query.kind === 'question' || req.query.kind === 'post') filter.kind = req.query.kind;
  if (req.query.feed === 'bookmarks') filter.bookmarks = me;
  if (req.query.feed === 'following') filter.$and = [{ authorId: { $in: await following(me) } }];
  const term = searchRegex(req.query.search);
  if (term) filter.$or = [{ title: term }, { body: term }];
  const page = pageParams(req, 20);
  const [posts, total] = await Promise.all([CommunityPost.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit), CommunityPost.countDocuments(filter)]);
  sendSuccess(res, posts.map((p) => presentPost(p, me)), 200, { meta: page.meta(total) });
}));

communityRouter.post('/posts', receiptUpload.single('image'), asyncHandler(async (req, res) => {
  try {
    if (req.file && (!req.file.mimetype.startsWith('image/') || !hasAllowedSignature(req.file.path))) throw ApiError.badRequest('Attach a PNG, JPEG or WEBP image');
    const body = z.object({ kind: z.enum(['post', 'question']).default('post'), group: z.enum(GROUPS as [string]).default('General'), title: z.string().trim().min(4).max(140), body: z.string().trim().min(2).max(5000) }).parse(req.body);
    const post = await CommunityPost.create({ ...body, authorId: req.user!.sub, authorName: req.user!.name, authorRole: req.user!.role, imageFile: req.file?.filename });
    sendSuccess(res, presentPost(post, req.user!.sub), 201);
  } catch (err) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    throw err;
  }
}));
communityRouter.get('/posts/:id/image', asyncHandler(async (req, res) => {
  const post = await visiblePost(req.params.id, req.user!.sub, req.user!.role === 'admin');
  if (!post.imageFile) throw ApiError.notFound('No image');
  res.sendFile(path.join(path.resolve(env.uploadDir), path.basename(post.imageFile)));
}));
communityRouter.delete('/posts/:id', asyncHandler(async (req, res) => {
  const post = await visiblePost(req.params.id, req.user!.sub, req.user!.role === 'admin');
  if (String(post.authorId) !== req.user!.sub && req.user!.role !== 'admin') throw ApiError.forbidden('Only the author can delete this post');
  if (post.imageFile) fs.rmSync(path.join(path.resolve(env.uploadDir), path.basename(post.imageFile)), { force: true });
  await Promise.all([CommunityComment.deleteMany({ postId: post._id }), post.deleteOne()]);
  sendSuccess(res, { deleted: true });
}));
communityRouter.post('/posts/:id/:toggle', asyncHandler(async (req, res, next) => {
  if (req.params.toggle !== 'like' && req.params.toggle !== 'bookmark') return next();
  const post = await visiblePost(req.params.id, req.user!.sub, false);
  const field = req.params.toggle === 'like' ? 'likes' : 'bookmarks';
  const has = post[field].some((v: unknown) => String(v) === req.user!.sub);
  const updated = await CommunityPost.findByIdAndUpdate(post._id, has ? { $pull: { [field]: req.user!.sub } } : { $addToSet: { [field]: req.user!.sub } }, { new: true });
  sendSuccess(res, presentPost(updated, req.user!.sub));
}));
communityRouter.get('/posts/:id/comments', asyncHandler(async (req, res) => {
  const post = await visiblePost(req.params.id, req.user!.sub, req.user!.role === 'admin');
  sendSuccess(res, await CommunityComment.find({ postId: post._id, hidden: false }).sort({ createdAt: 1 }).limit(200));
}));
communityRouter.post('/posts/:id/comments', asyncHandler(async (req, res) => {
  const post = await visiblePost(req.params.id, req.user!.sub, false);
  const body = z.string().trim().min(1).max(2000).parse(req.body.body);
  const comment = await CommunityComment.create({ postId: post._id, body, authorId: req.user!.sub, authorName: req.user!.name, authorRole: req.user!.role });
  await CommunityPost.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
  sendSuccess(res, comment, 201);
}));

/* Profiles and follows */
communityRouter.get('/profile', asyncHandler(async (req, res) => {
  sendSuccess(res, (await FarmerProfile.findOne({ userId: req.user!.sub })) ?? { bio: '', crops: [], region: '', visibility: 'public', allowMessages: 'followers' });
}));
communityRouter.put('/profile', asyncHandler(async (req, res) => {
  const body = z.object({ bio: z.string().max(500).default(''), crops: z.array(z.string().max(40)).max(15).default([]), region: z.string().max(80).default(''), visibility: z.enum(['public', 'followers', 'private']), allowMessages: z.enum(['everyone', 'followers', 'none']) }).parse(req.body);
  sendSuccess(res, await FarmerProfile.findOneAndUpdate({ userId: req.user!.sub }, { $set: body }, { new: true, upsert: true }));
}));
communityRouter.get('/farmers/:id', asyncHandler(async (req, res) => {
  const userId = id.parse(req.params.id);
  const user = await User.findOne({ _id: userId, isActive: true }).select('name role');
  if (!user) throw ApiError.notFound('Farmer not found');
  const [profile, followers, isFollowing] = await Promise.all([FarmerProfile.findOne({ userId }), Follow.countDocuments({ followeeId: userId }), Follow.exists({ followerId: req.user!.sub, followeeId: userId })]);
  const visible = userId === req.user!.sub || !profile || profile.visibility === 'public' || (profile.visibility === 'followers' && isFollowing);
  sendSuccess(res, { id: userId, name: user.name, role: user.role, followers, following: Boolean(isFollowing), ...(visible ? { bio: profile?.bio ?? '', crops: profile?.crops ?? [], region: profile?.region ?? '' } : { private: true }) });
}));
communityRouter.put('/farmers/:id/follow', asyncHandler(async (req, res) => {
  const followeeId = id.parse(req.params.id);
  const follow = z.boolean().parse(req.body.follow);
  if (followeeId === req.user!.sub) throw ApiError.badRequest('You cannot follow yourself');
  if (!(await User.exists({ _id: followeeId, isActive: true }))) throw ApiError.notFound('Farmer not found');
  if (follow) await Follow.updateOne({ followerId: req.user!.sub, followeeId }, {}, { upsert: true });
  else await Follow.deleteOne({ followerId: req.user!.sub, followeeId });
  sendSuccess(res, { following: follow });
}));

/* Private messages */
communityRouter.get('/messages', asyncHandler(async (req, res) => {
  const me = req.user!.sub;
  const rows = await DirectMessage.find({ $or: [{ fromId: me }, { toId: me }] }).sort({ createdAt: -1 }).limit(500);
  const threads = new Map<string, Doc>();
  for (const m of rows) {
    const other = String(String(m.fromId) === me ? m.toId : m.fromId);
    const thread = threads.get(other) ?? { userId: other, last: m.body, at: m.createdAt, unread: 0 };
    if (String(m.toId) === me && !m.readAt) thread.unread++;
    threads.set(other, thread);
  }
  const users = await User.find({ _id: { $in: [...threads.keys()] } }).select('name');
  sendSuccess(res, [...threads.values()].map((t) => ({ ...t, name: users.find((u) => u.id === t.userId)?.name ?? 'Former user' })));
}));
communityRouter.get('/messages/:id', asyncHandler(async (req, res) => {
  const me = req.user!.sub;
  const other = id.parse(req.params.id);
  await DirectMessage.updateMany({ fromId: other, toId: me, readAt: null }, { $set: { readAt: new Date() } });
  sendSuccess(res, (await DirectMessage.find({ $or: [{ fromId: me, toId: other }, { fromId: other, toId: me }] }).sort({ createdAt: -1 }).limit(100)).reverse());
}));
communityRouter.post('/messages/:id', asyncHandler(async (req, res) => {
  const me = req.user!.sub;
  const toId = id.parse(req.params.id);
  if (toId === me || !(await User.exists({ _id: toId, isActive: true }))) throw ApiError.badRequest('Choose another farmer');
  const profile = await FarmerProfile.findOne({ userId: toId });
  const rule = profile?.allowMessages ?? 'followers';
  // A reply to someone who wrote first is always allowed unless messaging is off.
  const allowed = rule === 'everyone' || (rule === 'followers' && ((await Follow.exists({ followerId: toId, followeeId: me })) || (await DirectMessage.exists({ fromId: toId, toId: me }))));
  if (!allowed) throw ApiError.forbidden('This farmer does not accept messages from you');
  const message = await DirectMessage.create({ fromId: me, toId, body: z.string().trim().min(1).max(2000).parse(req.body.body) });
  emitUserEvent(toId, 'message:received', { fromId: me, fromName: req.user!.name! });
  sendSuccess(res, message, 201);
}));

/* Reports and moderation */
communityRouter.post('/reports', asyncHandler(async (req, res) => {
  const body = z.object({ targetType: z.enum(['post', 'comment']), targetId: id, reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const Target = body.targetType === 'post' ? CommunityPost : CommunityComment;
  if (!(await Target.exists({ _id: body.targetId }))) throw ApiError.notFound('Content not found');
  await ContentReport.updateOne({ targetId: body.targetId, reporterId: req.user!.sub }, { $setOnInsert: { ...body, reporterId: req.user!.sub, status: 'open' } }, { upsert: true });
  // Several independent reports hide content until a moderator looks.
  if ((await ContentReport.countDocuments({ targetId: body.targetId, status: 'open' })) >= AUTO_HIDE_REPORTS) await Target.updateOne({ _id: body.targetId }, { hidden: true });
  sendSuccess(res, { reported: true }, 201);
}));
communityRouter.get('/reports', authorize('admin'), asyncHandler(async (_req, res) => {
  const reports = await ContentReport.find({ status: 'open' }).sort({ createdAt: -1 }).limit(200);
  const ids = reports.map((r) => r.targetId);
  const content = [...(await CommunityPost.find({ _id: { $in: ids } })), ...(await CommunityComment.find({ _id: { $in: ids } }))];
  sendSuccess(res, reports.map((r) => { const c = content.find((x) => String(x._id) === String(r.targetId)); return { ...r.toObject(), preview: c ? (c.title ?? c.body) : 'Deleted', author: c?.authorName }; }));
}));
communityRouter.post('/reports/:id/:decision', authorize('admin'), asyncHandler(async (req, res) => {
  const decision = z.enum(['remove', 'keep']).parse(req.params.decision);
  const report: Doc = await ContentReport.findById(id.parse(req.params.id));
  if (!report) throw ApiError.notFound('Report not found');
  const Target = report.targetType === 'post' ? CommunityPost : CommunityComment;
  await Target.updateOne({ _id: report.targetId }, { hidden: decision === 'remove' });
  await ContentReport.updateMany({ targetId: report.targetId }, { status: decision === 'remove' ? 'removed' : 'kept' });
  await writeAuditLog(req, `MODERATION_${decision.toUpperCase()}`, report.targetType, String(report.targetId));
  sendSuccess(res, { decision });
}));
