/** Applies work queued while offline: each operation once, and never over a newer server record. */
import { Router } from 'express';
import mongoose, { Schema } from 'mongoose';
import { z } from 'zod';
import { createExpenseSchema } from '@farmtwin/validation';
import { authenticate } from '../middleware';
import { Expense } from '../models';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { date, farmContext, id, ownedDoc, type Doc } from './core';
import { completeTask, FarmTask } from './operations';

const schema = new Schema({ userId: { type: Schema.Types.ObjectId, required: true }, clientId: { type: String, required: true }, result: Schema.Types.Mixed, createdAt: { type: Date, default: Date.now, expires: 90 * 86_400 } });
schema.index({ userId: 1, clientId: 1 }, { unique: true });
export const SyncOperation = mongoose.model('SyncOperation', schema);

const base = { clientId: z.string().min(8).max(64) };
const operation = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('expense.create'), payload: createExpenseSchema }),
  z.object({ ...base, type: z.literal('task.create'), payload: z.object({ farmId: id, title: z.string().trim().min(1).max(140), dueDate: date }) }),
  z.object({ ...base, type: z.literal('task.status'), payload: z.object({ taskId: id, status: z.enum(['todo', 'in_progress', 'done']), baseUpdatedAt: z.string().datetime() }) }),
]);

async function apply(op: z.infer<typeof operation>, user: NonNullable<Express.Request['user']>) {
  if (op.type === 'expense.create') {
    await farmContext(op.payload.farmId, user, true);
    const doc = await Expense.create({ ...op.payload, date: new Date(op.payload.date), ownerId: user.sub });
    return { status: 'applied', recordId: doc.id };
  }
  if (op.type === 'task.create') {
    const ctx = await farmContext(op.payload.farmId, user, true);
    const doc: Doc = await FarmTask.create({ ...op.payload, farmId: ctx.farm._id, createdBy: user.sub });
    return { status: 'applied', recordId: doc.id };
  }
  const { doc, ctx } = await ownedDoc(FarmTask, op.payload.taskId, user, true);
  if (doc.updatedAt.toISOString() !== op.payload.baseUpdatedAt) {
    return { status: 'conflict', message: 'This task changed on the server after you went offline', server: { status: doc.status, updatedAt: doc.updatedAt } };
  }
  doc.status = op.payload.status;
  await doc.save();
  if (doc.status === 'done' && !doc.completedAt) await completeTask(doc, ctx);
  return { status: 'applied', recordId: doc.id };
}

export const syncRouter = Router();
syncRouter.use(authenticate);
syncRouter.post('/', asyncHandler(async (req, res) => {
  const { operations } = z.object({ operations: z.array(z.unknown()).min(1).max(50) }).parse(req.body);
  const results: Array<Record<string, unknown>> = [];
  for (const raw of operations) {
    const clientId = String((raw as { clientId?: unknown })?.clientId ?? '');
    try {
      const op = operation.parse(raw);
      const key = { userId: req.user!.sub, clientId: op.clientId };
      // The unique index makes this claim atomic, so a resent operation cannot run twice.
      const claimed = await SyncOperation.create(key).catch((err) => { if (err.code === 11000) return null; throw err; });
      if (!claimed) {
        const previous = await SyncOperation.findOne(key);
        results.push({ clientId, ...(previous?.result ?? { status: 'error', message: 'Still being processed. Try again shortly.' }) });
        continue;
      }
      try {
        const result = await apply(op, req.user!);
        // A conflict is not remembered, so the user's decision can be sent again.
        if (result.status === 'conflict') await claimed.deleteOne();
        else await SyncOperation.updateOne(key, { $set: { result } });
        results.push({ clientId, ...result });
      } catch (err) {
        await claimed.deleteOne();
        throw err;
      }
    } catch (err) {
      const message = err instanceof z.ZodError ? 'Some values are not valid' : err instanceof ApiError ? err.message : 'Could not be saved';
      results.push({ clientId, status: 'error', message });
    }
  }
  sendSuccess(res, results);
}));
