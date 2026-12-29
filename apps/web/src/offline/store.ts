/** IndexedDB cache of farm records and the queue of changes made offline. No credentials are stored. */
import Dexie, { type Table } from 'dexie';

export interface CachedFarm { key: string; userId: string; farmId: string; farm: { name: string }; plots: Array<Record<string, any>>; tasks: Array<Record<string, any>>; savedAt: string } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface QueuedOp {
  clientId: string; userId: string; type: 'expense.create' | 'task.create' | 'task.status'; label: string;
  payload: Record<string, unknown>; createdAt: number; state: 'pending' | 'conflict' | 'error'; message?: string;
  server?: { status: string; updatedAt: string };
}
export interface SyncResult { clientId: string; status: 'applied' | 'conflict' | 'error'; message?: string; server?: QueuedOp['server'] }

class OfflineDb extends Dexie {
  farms!: Table<CachedFarm, string>;
  queue!: Table<QueuedOp, string>;
  constructor() {
    super('farmtwin-offline');
    this.version(1).stores({ farms: 'key, userId', queue: 'clientId, userId' });
  }
}
export const offlineDb = new OfflineDb();

export const queued = (userId: string) => offlineDb.queue.where('userId').equals(userId).sortBy('createdAt');

export async function enqueue(userId: string, type: QueuedOp['type'], label: string, payload: Record<string, unknown>) {
  await offlineDb.queue.add({ clientId: crypto.randomUUID(), userId, type, label, payload, createdAt: Date.now(), state: 'pending' });
  window.dispatchEvent(new Event('ft-queue'));
}

/** Sends pending operations. Only the signed-in user's own entries are ever sent. */
export async function flushQueue(userId: string, send: (ops: Array<Pick<QueuedOp, 'clientId' | 'type' | 'payload'>>) => Promise<SyncResult[]>) {
  const pending = (await queued(userId)).filter((o) => o.state === 'pending').slice(0, 50);
  if (!pending.length) return { applied: 0, needsAttention: 0 };
  const results = await send(pending.map(({ clientId, type, payload }) => ({ clientId, type, payload })));
  let applied = 0;
  for (const r of results) {
    if (r.status === 'applied') { await offlineDb.queue.delete(r.clientId); applied++; }
    else await offlineDb.queue.update(r.clientId, { state: r.status, message: r.message, server: r.server });
  }
  window.dispatchEvent(new Event('ft-queue'));
  return { applied, needsAttention: results.length - applied };
}

/** The user chose to overwrite the newer server record with their offline change. */
export async function keepMine(op: QueuedOp) {
  await offlineDb.queue.update(op.clientId, { state: 'pending', payload: { ...op.payload, baseUpdatedAt: op.server!.updatedAt }, server: undefined, message: undefined });
  window.dispatchEvent(new Event('ft-queue'));
}
export async function discard(clientId: string) {
  await offlineDb.queue.delete(clientId);
  window.dispatchEvent(new Event('ft-queue'));
}
export async function clearOffline() {
  await Promise.all([offlineDb.farms.clear(), offlineDb.queue.clear()]);
}
