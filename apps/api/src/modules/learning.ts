/** Optional educational game layer. It reads farm records and never changes them. */
import { Router } from 'express';
import mongoose, { Schema } from 'mongoose';
import { z } from 'zod';
import { ACHIEVEMENTS, familyOf, levelFor, QUIZ, type LearningStats } from '@farmtwin/simulation-engine';
import { authenticate } from '../middleware';
import { Budget, Expense, Farm, FarmPlot, IrrigationLog, IrrigationSchedule, User } from '../models';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import type { Doc } from './core';
import { CarbonGoal, CropRotationPlan, DisasterScenario, EmissionRecord } from './simulations';

export const LearningProgress = mongoose.model('LearningProgress', new Schema({
  userId: { type: Schema.Types.ObjectId, unique: true, required: true }, correct: [String], leaderboard: { type: Boolean, default: false }, xp: { type: Number, default: 0 },
}, { timestamps: true }));
export const Achievement = mongoose.model('Achievement', new Schema({ userId: { type: Schema.Types.ObjectId, required: true }, key: String, earnedAt: Date }).index({ userId: 1, key: 1 }, { unique: true }));

async function statsFor(userId: string): Promise<LearningStats> {
  const farms = await Farm.find({ ownerId: userId }).select('_id');
  const farmId = { $in: farms.map((f) => f._id) };
  const [planted, irrigations, drip, scheduled, plans, disasters, budgets, goals] = await Promise.all([
    FarmPlot.distinct('farmId', { farmId }), IrrigationLog.countDocuments({ farmId }), IrrigationLog.countDocuments({ farmId, method: 'drip' }),
    IrrigationSchedule.countDocuments({ farmId, status: 'completed' }), CropRotationPlan.find({ farmId }) as Promise<Doc[]>, DisasterScenario.distinct('type', { farmId }),
    Budget.find({ farmId }), CarbonGoal.find({ farmId }) as Promise<Doc[]>,
  ]);
  let budgetsKept = 0;
  for (const b of budgets) {
    const sum = await Expense.aggregate([{ $match: { farmId: b.farmId, date: { $gte: b.startDate, $lte: b.endDate } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
    if (sum[0]?.total > 0 && sum[0].total <= b.limitAmount) budgetsKept++;
  }
  let carbonGoalsOnTrack = 0;
  for (const g of goals) {
    const used = await EmissionRecord.aggregate([{ $match: { farmId: g.farmId, date: { $gte: new Date(g.year, 0, 1), $lt: new Date(g.year + 1, 0, 1) } } }, { $group: { _id: null, total: { $sum: '$kgCo2e' } } }]);
    if (used[0]?.total > 0 && used[0].total <= g.targetKgCo2e) carbonGoalsOnTrack++;
  }
  return {
    farmsWithPlots: planted.length, irrigations, dripIrrigations: drip, scheduledCompleted: scheduled,
    rotationFamilies: Math.max(0, ...plans.map((p) => new Set(p.slots.filter((s: Doc) => s.cropName !== 'Fallow').map((s: Doc) => familyOf(s.cropName))).size)),
    disasterTypes: disasters.length, budgetsKept, carbonGoalsOnTrack,
  };
}

export const learningRouter = Router();
learningRouter.use(authenticate);

async function summary(userId: string) {
  const stats = await statsFor(userId);
  for (const a of ACHIEVEMENTS) {
    if (a.value(stats) >= a.target) await Achievement.updateOne({ userId, key: a.key }, { $setOnInsert: { earnedAt: new Date() } }, { upsert: true });
  }
  const [earned, progress] = await Promise.all([Achievement.find({ userId }), LearningProgress.findOneAndUpdate({ userId }, {}, { new: true, upsert: true, setDefaultsOnInsert: true })]);
  const xp = earned.length * 100 + progress!.correct.length * 20;
  if (xp !== progress!.xp) { progress!.xp = xp; await progress!.save(); }
  return {
    xp, ...levelFor(xp), leaderboardOptIn: progress!.leaderboard,
    achievements: ACHIEVEMENTS.map((a) => ({ key: a.key, title: a.title, rule: a.rule, target: a.target, progress: Math.min(a.target, a.value(stats)), earnedAt: earned.find((e) => e.key === a.key)?.earnedAt ?? null })),
    quiz: QUIZ.map(({ answer, why, ...q }) => ({ ...q, solved: progress!.correct.includes(q.id), ...(progress!.correct.includes(q.id) ? { why } : {}) })),
  };
}

learningRouter.get('/', asyncHandler(async (req, res) => { sendSuccess(res, await summary(req.user!.sub)); }));
learningRouter.post('/quiz/:id', asyncHandler(async (req, res) => {
  const question = QUIZ.find((q) => q.id === req.params.id);
  if (!question) throw ApiError.notFound('Question not found');
  const correct = z.number().int().min(0).max(10).parse(req.body.answer) === question.answer;
  if (correct) await LearningProgress.updateOne({ userId: req.user!.sub }, { $addToSet: { correct: question.id } }, { upsert: true });
  sendSuccess(res, { correct, why: correct ? question.why : 'Not quite. Try again.' });
}));
learningRouter.put('/leaderboard', asyncHandler(async (req, res) => {
  const join = z.boolean().parse(req.body.join);
  await LearningProgress.updateOne({ userId: req.user!.sub }, { $set: { leaderboard: join } }, { upsert: true });
  sendSuccess(res, { join });
}));
learningRouter.get('/leaderboard', asyncHandler(async (_req, res) => {
  const rows = await LearningProgress.find({ leaderboard: true }).sort({ xp: -1 }).limit(20);
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) }, isActive: true }).select('name');
  sendSuccess(res, rows.flatMap((r) => { const u = users.find((x) => String(x._id) === String(r.userId)); return u ? [{ name: u.name, xp: r.xp }] : []; }));
}));
