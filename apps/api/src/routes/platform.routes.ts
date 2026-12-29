import { Router } from 'express';
import { createKnowledgeArticleSchema, createRecommendationSchema, platformSettingsSchema } from '@farmtwin/validation';
import {
  AuditLog, Crop, Farm, FarmPlot, KnowledgeArticle, Notification, Recommendation, RefreshToken, Report,
  SensorReading, User,
} from '../models';
import {
  authenticate,
  authorize,
  canAccessFarm,
  optionalAuth,
  validate,
  writeAuditLog,
} from '../middleware';
import { getWeatherForFarm } from '../services/weather.service';
import { getRecentLogs } from '../config/logger';
import { REPORT_TYPES, buildReport, type ReportType } from '../services/report.service';
import { getSettings } from '../services/settings.service';
import { disconnectUser, emitFarmEvent } from '../sockets';
import { escapeCsvCell, streamPdfReport, toCsv } from '../utils/export';
import { farmScope, pageParams, searchRegex } from '../utils/query';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';

// Weather
export const weatherRouter = Router();
weatherRouter.use(authenticate);

weatherRouter.get(
  '/:farmId',
  asyncHandler(async (req, res) => {
    await canAccessFarm(req.params.farmId, req.user!, false);
    const mode = req.query.mode === 'real' ? 'real' : 'simulated';
    const record = await getWeatherForFarm(req.params.farmId, mode);
    sendSuccess(res, record);
  })
);

// Recommendations
export const recommendationRouter = Router();
recommendationRouter.use(authenticate);

recommendationRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    const filter: Record<string, unknown> = {};
    if (farmId) {
      await canAccessFarm(farmId, req.user!, false);
      filter.farmId = farmId;
    } else {
      filter.farmId = { $in: (await Farm.find(farmScope(req.user!)).select('_id')).map((x) => x._id) };
    }
    if (['active', 'read', 'resolved', 'dismissed'].includes(String(req.query.status))) filter.status = req.query.status;
    const recs = await Recommendation.find(filter).sort({ createdAt: -1 }).limit(100);
    sendSuccess(res, recs);
  })
);

recommendationRouter.post(
  '/',
  authorize('expert', 'admin'),
  validate(createRecommendationSchema),
  asyncHandler(async (req, res) => {
    const farm = await canAccessFarm(req.body.farmId, req.user!, false);
    const share = farm.sharedWith.find((x) => x.userId.toString() === req.user!.sub);
    if (req.user!.role !== 'admin' && !share && farm.ownerId.toString() !== req.user!.sub) throw ApiError.forbidden();
    if (share?.permission === 'view') throw ApiError.forbidden('This farm is shared with you as view only');
    const rec = await Recommendation.create({
      ...req.body,
      plotId: req.body.plotId || null,
      authorId: req.user!.sub,
      ruleId: 'EXPERT_ADVICE',
      status: 'active',
      source: 'expert',
    });
    emitFarmEvent(req.body.farmId, 'recommendation:created', {
      farmId: req.body.farmId, id: rec._id.toString(), ruleId: rec.ruleId, severity: rec.severity,
      title: rec.title, suggestedAction: rec.suggestedAction,
    });
    await writeAuditLog(req, 'RECOMMENDATION_PUBLISH', 'Recommendation', rec._id.toString());
    sendSuccess(res, rec, 201);
  })
);

recommendationRouter.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const status = req.body?.status;
    if (!['active', 'read', 'resolved', 'dismissed'].includes(status)) {
      throw ApiError.badRequest('Invalid recommendation status');
    }
    const rec = await Recommendation.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recommendation not found');
    await canAccessFarm(rec.farmId.toString(), req.user!, false);
    rec.status = status;
    await rec.save();
    sendSuccess(res, rec);
  })
);

// Notifications
export const notificationRouter = Router();
notificationRouter.use(authenticate);

notificationRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const severity = req.query.severity as string | undefined;
    const filter: Record<string, unknown> = { userId: req.user!.sub };
    if (severity && ['info', 'warning', 'critical'].includes(severity)) filter.severity = severity;
    if (req.query.unread === 'true') filter.isRead = false;
    const page = pageParams(req, 50);
    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId: req.user!.sub, isRead: false }),
    ]);
    sendSuccess(res, { items, unreadCount, pagination: page.meta(total) });
  })
);

notificationRouter.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const doc = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!.sub },
      { $set: { isRead: true } },
      { new: true }
    );
    if (!doc) throw ApiError.notFound('Notification not found');
    sendSuccess(res, doc);
  })
);

notificationRouter.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    await Notification.updateMany({ userId: req.user!.sub, isRead: false }, { $set: { isRead: true } });
    sendSuccess(res, { updated: true });
  })
);

// Reports & Exports
export const reportRouter = Router();
reportRouter.use(authenticate);

reportRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await Report.find({ userId: req.user!.sub }).sort({ createdAt: -1 }).limit(50);
    sendSuccess(res, items);
  })
);

reportRouter.get(
  '/export/:farmId',
  asyncHandler(async (req, res) => {
    const farm = await canAccessFarm(req.params.farmId, req.user!, false);
    const type = String(req.query.type ?? 'farm_health') as ReportType;
    if (!REPORT_TYPES.includes(type)) throw ApiError.badRequest(`type must be one of ${REPORT_TYPES.join(', ')}`);
    const format = req.query.format === 'csv' ? 'csv' : 'pdf';
    const data = await buildReport(type, farm);
    const label = type.replace(/_/g, ' ');

    await Report.create({
      userId: req.user!.sub,
      farmId: farm._id,
      type,
      format,
      title: `${farm.name} — ${label} report`,
      summary: `${data.rows.length} records`,
    });
    const filename = `farmtwin-${farm.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${type}.${format}`;
    const disclaimer = 'Built from simulated telemetry and heuristic models; not validated agronomic advice.';

    if (format === 'csv') {
      const notes = [disclaimer, ...data.assumptions, `Generated ${new Date().toISOString()}`];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(`${toCsv(data.headers, data.rows)}\r\n\r\n${notes.map((n) => escapeCsvCell(`# ${n}`)).join('\r\n')}`);
      return;
    }

    streamPdfReport(res, {
      filename,
      title: `${label.toUpperCase()} REPORT`,
      subtitle: `${farm.name} • ${farm.location}`,
      disclaimer,
      charts: data.charts,
      sections: [...data.sections, { heading: 'Calculation assumptions', lines: data.assumptions }],
    });
  })
);

// Knowledge Center
export const knowledgeRouter = Router();

knowledgeRouter.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const language = typeof req.query.language === 'string' ? req.query.language.trim() : '';
    const filter: Record<string, unknown> = { published: true };
    if (category) filter.category = category;
    if (language && ['en', 'hi', 'gu'].includes(language)) filter.language = language;
    const term = searchRegex(req.query.search);
    if (term) filter.$or = [{ title: term }, { summary: term }, { tags: term }];
    if (req.query.bookmarked === 'true' && req.user) {
      const me = await User.findById(req.user.sub);
      filter._id = { $in: me?.bookmarkedArticles ?? [] };
    }
    const page = pageParams(req, 50);
    const articles = await KnowledgeArticle.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit);
    sendSuccess(res, articles, 200, { meta: page.meta(await KnowledgeArticle.countDocuments(filter)) });
  })
);

knowledgeRouter.post(
  '/',
  authenticate,
  authorize('expert', 'admin'),
  validate(createKnowledgeArticleSchema),
  asyncHandler(async (req, res) => {
    const article = await KnowledgeArticle.create({ ...req.body, authorId: req.user!.sub, authorName: req.user!.name });
    await writeAuditLog(req, 'ARTICLE_PUBLISH', 'KnowledgeArticle', article._id.toString());
    sendSuccess(res, article, 201);
  })
);

async function ownArticle(req: import('express').Request) {
  const article = await KnowledgeArticle.findById(req.params.id);
  if (!article) throw ApiError.notFound('Article not found');
  if (req.user!.role !== 'admin' && article.authorId?.toString() !== req.user!.sub) {
    throw ApiError.forbidden('Only the author or an administrator can change this article');
  }
  return article;
}

knowledgeRouter.patch(
  '/:id',
  authenticate,
  authorize('expert', 'admin'),
  asyncHandler(async (req, res) => {
    const article = await ownArticle(req);
    const updates = createKnowledgeArticleSchema.partial().parse(req.body);
    Object.assign(article, Object.fromEntries(Object.entries(updates).filter(([k]) => k in req.body)));
    await article.save();
    await writeAuditLog(req, 'ARTICLE_UPDATE', 'KnowledgeArticle', article._id.toString());
    sendSuccess(res, article);
  })
);

knowledgeRouter.delete(
  '/:id',
  authenticate,
  authorize('expert', 'admin'),
  asyncHandler(async (req, res) => {
    const article = await ownArticle(req);
    await article.deleteOne();
    await writeAuditLog(req, 'ARTICLE_DELETE', 'KnowledgeArticle', article._id.toString());
    sendSuccess(res, { deleted: true });
  })
);

knowledgeRouter.post(
  '/:id/bookmark',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user!.sub);
    if (!user) throw ApiError.notFound('User not found');
    const id = req.params.id;
    const exists = user.bookmarkedArticles.some((b) => b.toString() === id);
    if (exists) {
      user.bookmarkedArticles = user.bookmarkedArticles.filter((b) => b.toString() !== id);
    } else {
      user.bookmarkedArticles.push(id as unknown as import('mongoose').Types.ObjectId);
    }
    await user.save();
    sendSuccess(res, { bookmarked: !exists, count: user.bookmarkedArticles.length });
  })
);

// Admin Dashboard
export const adminRouter = Router();
adminRouter.use(authenticate, authorize('admin'));

adminRouter.get(
  '/analytics',
  asyncHandler(async (_req, res) => {
    const [users, farms, plots, readings, crops, articles, auditCount, recentLogs] = await Promise.all([
      User.countDocuments(),
      Farm.countDocuments(),
      FarmPlot.countDocuments(),
      SensorReading.countDocuments(),
      Crop.countDocuments(),
      KnowledgeArticle.countDocuments(),
      AuditLog.countDocuments(),
      AuditLog.find().sort({ createdAt: -1 }).limit(30),
    ]);

    const roleAgg = await User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]);
    sendSuccess(res, {
      counts: { users, farms, plots, readings, crops, articles, auditLogs: auditCount },
      usersByRole: roleAgg.map((r) => ({ role: r._id, count: r.count })),
      recentAuditLogs: recentLogs,
    });
  })
);

adminRouter.get(
  '/users',
  asyncHandler(async (req, res) => {
    const term = searchRegex(req.query.search);
    const filter = term ? { $or: [{ name: term }, { email: term }] } : {};
    const page = pageParams(req);
    const users = await User.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit);
    sendSuccess(res, users, 200, { meta: page.meta(await User.countDocuments(filter)) });
  })
);

adminRouter.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const update: Record<string, unknown> = {};
    if (['farmer', 'expert', 'admin'].includes(req.body.role)) update.role = req.body.role;
    if (typeof req.body.isActive === 'boolean') update.isActive = req.body.isActive;
    if (req.params.id === req.user!.sub) throw ApiError.badRequest('You cannot change your own role or status');
    const user = await User.findByIdAndUpdate(req.params.id, { $set: update }, { new: true });
    if (!user) throw ApiError.notFound('User not found');
    if (update.isActive === false) {
      await RefreshToken.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
      disconnectUser(user._id.toString());
    }
    await writeAuditLog(req, 'ADMIN_USER_UPDATE', 'User', user._id.toString(), update);
    sendSuccess(res, user);
  })
);

adminRouter.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const page = pageParams(req, 50);
    const logs = await AuditLog.find().sort({ createdAt: -1 }).skip(page.skip).limit(page.limit);
    sendSuccess(res, logs, 200, { meta: page.meta(await AuditLog.countDocuments()) });
  })
);

adminRouter.get('/system-logs', (_req, res) => {
  sendSuccess(res, getRecentLogs());
});

adminRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => sendSuccess(res, await getSettings()))
);

adminRouter.patch(
  '/settings',
  validate(platformSettingsSchema),
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    Object.assign(settings, req.body);
    await settings.save();
    await writeAuditLog(req, 'ADMIN_SETTINGS_UPDATE', 'PlatformSettings', settings._id.toString(), req.body);
    sendSuccess(res, settings);
  })
);
