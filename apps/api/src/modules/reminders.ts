import { serviceStatus } from '@farmtwin/simulation-engine';
import { Farm } from '../models';
import { raiseAlert } from '../services/alerts.service';
import { Equipment, InventoryItem } from './operations';
import type { Doc } from './core';

/** Hourly: tells farm owners about stock at its reorder level and overdue equipment service. */
export async function sendOperationReminders(now = new Date()): Promise<number> {
  const [low, equipment] = await Promise.all([
    InventoryItem.find({ reorderLevel: { $gt: 0 }, $expr: { $lte: ['$quantity', '$reorderLevel'] } }) as Promise<Doc[]>,
    Equipment.find({ serviceIntervalDays: { $gt: 0 }, status: { $ne: 'retired' } }) as Promise<Doc[]>,
  ]);
  const overdue = equipment.filter((e) => serviceStatus(e.lastServiceDate ?? e.purchaseDate ?? e.createdAt, e.serviceIntervalDays, now).overdue);
  const farms = new Map((await Farm.find({ _id: { $in: [...low, ...overdue].map((d) => d.farmId) } })).map((f) => [f._id.toString(), f]));
  let sent = 0;
  // One alert per farm and type, so the message lists everything that needs attention.
  for (const [farmId, farm] of farms) {
    const base = { userId: farm.ownerId.toString(), farmId, severity: 'warning' as const };
    const stock = low.filter((i) => i.farmId.toString() === farmId);
    if (stock.length && await raiseAlert({ ...base, type: 'low_stock', title: 'Stock is running low', message: `At or below reorder level: ${stock.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(', ')}.` })) sent++;
    const due = overdue.filter((e) => e.farmId.toString() === farmId);
    if (due.length && await raiseAlert({ ...base, type: 'equipment_service', title: 'Equipment service overdue', message: `Service is overdue for ${due.map((e) => e.name).join(', ')}.` })) sent++;
  }
  return sent;
}
