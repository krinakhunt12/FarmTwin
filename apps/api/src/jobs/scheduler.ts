import cron, { type ScheduledTask } from 'node-cron';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { Expense } from '../models';
import { sendOperationReminders } from '../modules/reminders';

let cronTask: ScheduledTask | null = null;

const INTERVAL_DAYS = { weekly: 7, monthly: 30, seasonal: 120 } as const;

/** Copies recurring expenses once their interval has elapsed. */
export async function generateRecurringExpenses(now = new Date()): Promise<number> {
  const templates = await Expense.find({ isRecurring: true });
  let created = 0;
  for (const t of templates) {
    const days = INTERVAL_DAYS[t.recurringInterval ?? 'monthly'];
    let due = new Date((t.lastRecurredAt ?? t.date).getTime() + days * 86400000);
    // Cap catch-up so a very old start date cannot flood the ledger.
    for (let i = 0; i < 12 && due <= now; i++) {
      await Expense.create({
        farmId: t.farmId, plotId: t.plotId, ownerId: t.ownerId, cropName: t.cropName, category: t.category,
        amount: t.amount, currency: t.currency, date: due, description: `${t.description} (recurring)`.slice(0, 300),
      });
      t.lastRecurredAt = due;
      due = new Date(due.getTime() + days * 86400000);
      created += 1;
    }
    if (t.isModified('lastRecurredAt')) await t.save();
  }
  return created;
}

export function startScheduledJobs(): void {
  if (env.isTest) return;
  const run = () => {
    generateRecurringExpenses().catch((err) => logger.error('Recurring expense job failed', { err: String(err) }));
    sendOperationReminders().catch((err) => logger.error('Operations reminder job failed', { err: String(err) }));
  };
  void run();
  cronTask = cron.schedule('0 * * * *', run);
}

export function stopScheduledJobs(): void {
  cronTask?.stop();
  cronTask = null;
}
