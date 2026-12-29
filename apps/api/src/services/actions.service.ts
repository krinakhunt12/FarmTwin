/**
 * The only way automation, agents and the assistant change farm data. Every action is virtual:
 * nothing here talks to physical equipment.
 */
import { z } from 'zod';
import { Farm, FarmPlot, IrrigationSchedule, Notification, Report } from '../models';
import { recordExpense, type Ctx } from '../modules/core';
import { FarmTask } from '../modules/operations';
import { runSimulationTick } from '../simulation/manager';
import { emitFarmEvent, emitUserEvent } from '../sockets';
import { ApiError } from '../utils/http';
import { logger } from '../config/logger';
import { adviseForPlot } from './farm.service';

type FarmDoc = InstanceType<typeof Farm>;
const plotId = z.string().regex(/^[a-f\d]{24}$/i);
const text = (max: number) => z.string().trim().min(1).max(max);

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('notify'), params: z.object({ title: text(120), message: text(500) }) }),
  z.object({ type: z.literal('schedule_irrigation'), params: z.object({ plotId, liters: z.coerce.number().positive().max(1e7).optional(), inHours: z.coerce.number().min(0).max(720).default(1) }) }),
  z.object({ type: z.literal('pause_irrigation'), params: z.object({}).default({}) }),
  z.object({ type: z.literal('create_task'), params: z.object({ title: text(160), plotId: plotId.optional(), dueInDays: z.coerce.number().min(0).max(365).default(1), taskType: z.enum(['sowing', 'irrigation', 'harvesting', 'maintenance', 'transport', 'other']).default('other') }) }),
  z.object({ type: z.literal('generate_report'), params: z.object({ reportType: z.enum(['farm_health', 'soil_condition', 'crop_growth', 'irrigation', 'expenses', 'yield_estimation']).default('farm_health') }) }),
  z.object({ type: z.literal('run_simulation'), params: z.object({}).default({}) }),
  z.object({ type: z.literal('add_expense'), params: z.object({ amount: z.coerce.number().positive().max(1e9), category: z.enum(['seeds', 'fertilizers', 'pesticides', 'labour', 'electricity', 'irrigation', 'machinery', 'transportation', 'land_rental', 'equipment_maintenance', 'other']).default('other'), description: text(200) }) }),
]);
export type FarmAction = z.infer<typeof actionSchema>;

/** Safe actions only add a reminder; they never touch water, money or schedules. */
export const SAFE_ACTIONS = new Set(['notify', 'create_task']);

export async function notifyOwner(farm: FarmDoc, title: string, message: string) {
  const userId = farm.ownerId.toString();
  const doc = await Notification.create({ userId, farmId: farm._id, type: 'automation', severity: 'info', title, message });
  emitUserEvent(userId, 'alert:created', { farmId: farm.id, id: doc.id, type: 'automation', severity: 'info', title, message, createdAt: doc.createdAt.toISOString() });
}

export async function executeAction(farm: FarmDoc, userId: string, input: unknown): Promise<string> {
  const action = actionSchema.parse(input);
  const plotOf = async (id: string) => {
    const plot = await FarmPlot.findOne({ _id: id, farmId: farm._id });
    if (!plot) throw ApiError.badRequest('The plot no longer belongs to this farm');
    return plot;
  };
  const changed = () => emitFarmEvent(farm.id, 'farm:updated', { farmId: farm.id, updatedAt: new Date().toISOString() });

  switch (action.type) {
    case 'notify':
      await notifyOwner(farm, action.params.title, action.params.message);
      return 'Notification sent.';
    case 'schedule_irrigation': {
      const plot = await plotOf(action.params.plotId);
      if (await IrrigationSchedule.exists({ plotId: plot._id, status: 'scheduled' })) return `${plot.name} already has a pending irrigation.`;
      const advice = adviseForPlot(farm, plot, {});
      const liters = Math.round(action.params.liters ?? advice.recommendedVolumeLiters);
      if (liters <= 0) throw ApiError.badRequest(`${plot.name} does not need water right now`);
      await IrrigationSchedule.create({
        farmId: farm._id, plotId: plot._id, method: plot.irrigationMethod, scheduledAt: new Date(Date.now() + action.params.inHours * 3600_000),
        durationMinutes: Math.max(5, advice.durationMinutes || 30), volumeLiters: liters, isAutomatic: true,
      });
      changed();
      return `Virtual irrigation of ${liters} L scheduled for ${plot.name}.`;
    }
    case 'pause_irrigation': {
      farm.autoIrrigation = false;
      await farm.save();
      const res = await IrrigationSchedule.updateMany({ farmId: farm._id, status: 'scheduled' }, { $set: { status: 'cancelled' } });
      changed();
      return `Automatic irrigation switched off and ${res.modifiedCount} pending cycle(s) cancelled.`;
    }
    case 'create_task': {
      const p = action.params;
      if (p.plotId) await plotOf(p.plotId);
      if (await FarmTask.exists({ farmId: farm._id, title: p.title, status: { $ne: 'done' } })) return `Task "${p.title}" is already open.`;
      await FarmTask.create({ farmId: farm._id, createdBy: userId, title: p.title, type: p.taskType, plotId: p.plotId ?? null, dueDate: new Date(Date.now() + p.dueInDays * 86_400_000) });
      return `Task "${p.title}" created.`;
    }
    case 'generate_report': {
      await Report.create({ userId, farmId: farm._id, type: action.params.reportType, format: 'pdf', title: `${farm.name}: ${action.params.reportType.replace(/_/g, ' ')}`, summary: 'Requested by automation. Download it from Reports.' });
      return 'Report added to Reports.';
    }
    case 'run_simulation':
      // Deferred, because this may be called from inside a simulation step.
      setImmediate(() => void runSimulationTick(farm.id).catch((err) => logger.error('Automation simulation step failed', { err: String(err) })));
      return 'One simulation step queued.';
    case 'add_expense': {
      const ctx = { farm, user: { sub: userId }, canEdit: true } as Ctx;
      await recordExpense(ctx, { category: action.params.category, amount: action.params.amount, description: action.params.description });
      return `Expense of ₹${action.params.amount} recorded.`;
    }
  }
}
