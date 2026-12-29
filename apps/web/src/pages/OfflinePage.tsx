import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark, InlineBanner, Panel } from '../components/UI';
import { discard, enqueue, keepMine, offlineDb, type CachedFarm } from '../offline/store';
import { cacheFarm, syncNow, useNetwork, useQueue } from '../offline/sync';
import { refreshSession } from '../services/api';
import { lastUserId, useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';

const CATEGORIES = ['seeds', 'fertilizer', 'pesticides', 'irrigation', 'labour', 'equipment', 'transportation', 'electricity', 'other'];
const today = () => new Date().toISOString().slice(0, 10);

export function OfflinePage() {
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? lastUserId();
  const online = useNetwork();
  const ops = useQueue(userId);
  const [farms, setFarms] = useState<CachedFarm[]>([]);
  const [farmKey, setFarmKey] = useState('');
  const farm = farms.find((f) => f.key === farmKey) ?? farms[0];
  const load = () => void (userId && offlineDb.farms.where('userId').equals(userId).toArray().then(setFarms));
  useEffect(load, [userId, ops.length]);

  const reconnect = async () => {
    if (!useAuthStore.getState().user) await refreshSession();
    await syncNow();
    const active = useUIStore.getState().selectedFarmId;
    if (active) await cacheFarm(active);
    load();
  };
  useEffect(() => { if (online) void reconnect(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (handler: (data: Record<string, string>) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    void handler(Object.fromEntries(new FormData(form)) as Record<string, string>).then(() => { form.reset(); void syncNow(); });
  };

  return (
    <main className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex justify-between items-center"><BrandMark />{user && <Link to="/dashboard" className="underline text-sm">Back to the app</Link>}</div>
      <h1 className="text-2xl font-bold">Offline work</h1>
      <InlineBanner tone={online ? 'info' : 'warning'}>{online ? 'You are online. Queued changes are sent automatically.' : 'No connection. Changes are kept on this device and sent when you reconnect.'}{online && !user && <> <Link to="/login" className="underline">Sign in</Link> to send them.</>}</InlineBanner>
      {!farm && <p className="text-sm text-muted">No farm has been saved on this device yet. Open the app once while online.</p>}
      {farm && userId && (
        <>
          <label className="text-xs inline-block">Farm<select className="ft-input block" value={farm.key} onChange={(e) => setFarmKey(e.target.value)}>{farms.map((f) => <option key={f.key} value={f.key}>{f.farm.name}</option>)}</select></label>
          <p className="text-xs text-muted">Saved copy from {new Date(farm.savedAt).toLocaleString('en-IN')}</p>
          <Panel title="Plots">{farm.plots.map((p) => <div key={p._id} className="text-sm">{p.name} — {p.cropName}, {p.areaInAcres} acres, {p.healthStatus} (simulated)</div>)}</Panel>
          <Panel title="Tasks">
            {farm.tasks.map((t) => {
              const waiting = ops.some((o) => o.payload.taskId === t._id);
              return (
                <div key={t._id} className="flex justify-between gap-2 text-sm py-1"><span>{t.title} · {String(t.dueDate).slice(0, 10)} · {t.status}{waiting && ' (change queued)'}</span>
                  {t.status !== 'done' && !waiting && <button type="button" className="underline text-xs" onClick={() => void enqueue(userId, 'task.status', `Complete “${t.title}”`, { taskId: t._id, status: 'done', baseUpdatedAt: t.updatedAt }).then(syncNow)}>Mark done</button>}</div>
              );
            })}
            <form className="flex flex-wrap gap-2 mt-3" onSubmit={submit((v) => enqueue(userId, 'task.create', `Task “${v.title}”`, { farmId: farm.farmId, title: v.title, dueDate: v.dueDate }))}>
              <input name="title" required aria-label="Task title" placeholder="New task" className="ft-input flex-1 min-w-[10rem]" />
              <input name="dueDate" type="date" required aria-label="Due date" defaultValue={today()} className="ft-input !w-auto" />
              <button type="submit" className="ft-btn-secondary">Add task</button>
            </form>
          </Panel>
          <Panel title="Record an expense">
            <form className="flex flex-wrap gap-2" onSubmit={submit((v) => enqueue(userId, 'expense.create', `Expense ₹${v.amount} ${v.category}`, { farmId: farm.farmId, amount: Number(v.amount), category: v.category, date: v.date, description: v.description }))}>
              <select name="category" aria-label="Category" className="ft-input !w-auto">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
              <input name="amount" type="number" min="1" step="0.01" required aria-label="Amount in rupees" placeholder="Amount ₹" className="ft-input !w-32" />
              <input name="date" type="date" required aria-label="Date" defaultValue={today()} className="ft-input !w-auto" />
              <input name="description" required aria-label="Description" placeholder="Description" className="ft-input flex-1 min-w-[10rem]" />
              <button type="submit" className="ft-btn-secondary">Save expense</button>
            </form>
          </Panel>
        </>
      )}
      <Panel title={`Waiting to sync (${ops.length})`}>
        {!ops.length && <p className="text-sm text-muted">Nothing is waiting.</p>}
        {ops.map((o) => (
          <div key={o.clientId} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
            <span>{o.label}{o.message && <span className="block text-xs text-danger">{o.message}{o.server && ` (server status: ${o.server.status})`}</span>}</span>
            <span className="flex gap-2">
              {o.state === 'conflict' && <button type="button" className="underline text-xs" onClick={() => void keepMine(o).then(syncNow)}>Apply mine</button>}
              <button type="button" className="underline text-xs text-danger" onClick={() => confirm('Discard this change?') && void discard(o.clientId)}>{o.state === 'conflict' ? 'Keep server version' : 'Discard'}</button>
            </span>
          </div>
        ))}
        {ops.length > 0 && <button type="button" className="ft-btn-primary mt-2" disabled={!online} onClick={() => void reconnect()}>Sync now</button>}
      </Panel>
    </main>
  );
}
