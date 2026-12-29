import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { flushQueue, offlineDb, queued, type QueuedOp } from './store';

let running: Promise<unknown> | null = null;

export function syncNow() {
  const user = useAuthStore.getState().user;
  if (!user || !navigator.onLine) return Promise.resolve();
  running ??= flushQueue(user.id, async (operations) => (await api.post('/sync', { operations })).data.data)
    .catch(() => undefined)
    .finally(() => { running = null; });
  return running;
}

const cachedAt = new Map<string, number>();

/** Keeps a copy of the active farm for use without a connection. Page changes are throttled to spare the rate limit. */
export async function cacheFarm(farmId: string, maxAgeMs = 0) {
  const user = useAuthStore.getState().user;
  if (!user || !navigator.onLine) return;
  const key = `${user.id}:${farmId}`;
  if (Date.now() - (cachedAt.get(key) ?? 0) < maxAgeMs) return;
  cachedAt.set(key, Date.now());
  try {
    const [farm, plots, tasks] = await Promise.all([api.get(`/farms/${farmId}`), api.get(`/farms/${farmId}/plots`), api.get('/tasks', { params: { farmId } })]);
    const detail = farm.data.data;
    await offlineDb.farms.put({ key: `${user.id}:${farmId}`, userId: user.id, farmId, farm: { name: (detail.farm ?? detail).name }, plots: plots.data.data, tasks: tasks.data.data, savedAt: new Date().toISOString() });
  } catch {
    // The previous copy stays; caching is best effort.
  }
}

export function useNetwork() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return online;
}

export function useQueue(userId: string | null) {
  const [ops, setOps] = useState<QueuedOp[]>([]);
  useEffect(() => {
    const load = () => void (userId ? queued(userId).then(setOps) : setOps([]));
    load();
    window.addEventListener('ft-queue', load);
    return () => window.removeEventListener('ft-queue', load);
  }, [userId]);
  return ops;
}
