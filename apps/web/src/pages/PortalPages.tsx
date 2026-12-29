import { useState } from 'react';
import type { SoilType } from '@farmtwin/shared-types';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ShieldCheck, UserCheck } from 'lucide-react';
import { api } from '../services/api';
import {
  InlineBanner,
  LoadingScreen,
  PageHeader,
  StatCard,
  Panel,
} from '../components/UI';
import { CropArt } from '../components/CropArt';
import { useFarm } from '../hooks/useFarm';
import { useAuthStore } from '../stores/authStore';
import { titleCase } from '../utils/format';

export function ExpertDashboardPage() {
  const qc = useQueryClient();
  const [notice, setNotice] = useState('');
  const [articleForm, setArticleForm] = useState({
    title: '',
    summary: '',
    content: '',
    category: 'irrigation',
    language: 'en',
  });

  const { data: farms = [], isLoading } = useQuery({
    queryKey: ['farms', 'list'],
    queryFn: async () => (await api.get('/farms')).data.data,
  });

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post('/knowledge', articleForm);
    setArticleForm({ title: '', summary: '', content: '', category: 'irrigation', language: 'en' });
    setNotice('Knowledge article published to the multilingual Knowledge Center.');
    void qc.invalidateQueries({ queryKey: ['knowledge'] });
  };

  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader title="Agricultural Expert Portal" description="Review shared digital twin farms and publish multilingual educational guides." />
      {notice && <InlineBanner tone="success">{notice}</InlineBanner>}

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        <StatCard label="Accessible Farms" value={farms.length} tone="forest" icon={<UserCheck className="w-4 h-4" />} />
        <StatCard label="Avg Soil Moisture" value={farms.length ? farms.reduce((s: number, f: { avgSoilMoisture?: number }) => s + (f.avgSoilMoisture ?? 0), 0) / farms.length : 0} decimals={1} suffix="%" tone="water" />
        <StatCard label="Plots under review" value={farms.reduce((s: number, f: { plotCount?: number }) => s + (f.plotCount ?? 0), 0)} tone="forest" icon={<BookOpen className="w-4 h-4" />} />
      </div>

      <AdviseForm farms={farms} />

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 ft-panel p-5 space-y-3">
          <h3 className="font-semibold">Farms shared with you</h3>
          <div className="space-y-2">
            {farms.map((f: { _id: string; name: string; location: string; avgSoilMoisture: number; plotCount: number }) => (
              <div key={f._id} className="p-3 rounded border border-line dark:border-darkline flex items-center justify-between text-sm">
                <div>
                  <Link to={`/farms/${f._id}`} className="font-semibold underline">{f.name}</Link>
                  <div className="text-xs text-muted">{f.location} · {f.plotCount} plots</div>
                </div>
                <span className="font-mono-num text-water font-semibold">{f.avgSoilMoisture}%</span>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={publish} className="lg:col-span-6 ft-panel p-5 space-y-3">
          <h3 className="font-semibold">Publish Knowledge Article</h3>
          <input required value={articleForm.title} onChange={(e) => setArticleForm({ ...articleForm, title: e.target.value })} className="ft-input" placeholder="Article title" />
          <input required value={articleForm.summary} onChange={(e) => setArticleForm({ ...articleForm, summary: e.target.value })} className="ft-input" placeholder="Short summary (min 10 chars)" />
          <textarea required rows={4} value={articleForm.content} onChange={(e) => setArticleForm({ ...articleForm, content: e.target.value })} className="ft-input" placeholder="Educational guidance (min 20 chars)..." />
          <div className="grid grid-cols-2 gap-3">
            <select value={articleForm.category} onChange={(e) => setArticleForm({ ...articleForm, category: e.target.value })} className="ft-input">
              <option value="irrigation">Irrigation</option>
              <option value="soil_management">Soil Management</option>
              <option value="crop_cultivation">Crop Cultivation</option>
              <option value="sustainable_farming">Sustainable Farming</option>
              <option value="budgeting">Budgeting</option>
              <option value="seasonal_planning">Seasonal Planning</option>
              <option value="agtech">Agricultural Technology</option>
            </select>
            <select value={articleForm.language} onChange={(e) => setArticleForm({ ...articleForm, language: e.target.value })} className="ft-input">
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="gu">Gujarati</option>
            </select>
          </div>
          <button type="submit" className="ft-btn-primary w-full">Publish Article</button>
        </form>
      </div>
    </div>
  );
}

function AdviseForm({ farms }: { farms: Array<{ _id: string; name: string }> }) {
  const empty = { farmId: '', plotId: '', title: '', explanation: '', suggestedAction: '', severity: 'info' };
  const [form, setForm] = useState(empty);
  const [sent, setSent] = useState(false);
  const farmId = form.farmId || farms[0]?._id || '';
  const { data: farm } = useFarm(farmId);

  return (
    <Panel title="Publish a recommendation" subtitle="The farmer sees it on their dashboard. Do not prescribe chemical dosages.">
      {sent && <InlineBanner tone="success">Recommendation published.</InlineBanner>}
      <form className="grid md:grid-cols-2 gap-3" onSubmit={async (e) => {
        e.preventDefault();
        await api.post('/recommendations', { ...form, farmId, plotId: form.plotId || null });
        setForm({ ...empty, farmId });
        setSent(true);
      }}>
        <select aria-label="Farm" value={farmId} onChange={(e) => setForm({ ...form, farmId: e.target.value, plotId: '' })} className="ft-input">
          {farms.map((f) => <option key={f._id} value={f._id}>{f.name}</option>)}
        </select>
        <select aria-label="Plot" value={form.plotId} onChange={(e) => setForm({ ...form, plotId: e.target.value })} className="ft-input">
          <option value="">Whole farm</option>
          {farm?.plots?.map((p: { _id: string; name: string; cropName: string; soilMoisture: number }) => <option key={p._id} value={p._id}>{p.name} — {p.cropName}, {p.soilMoisture}% moisture</option>)}
        </select>
        <input required minLength={4} maxLength={160} placeholder="Title" aria-label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="ft-input" />
        <select aria-label="Severity" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className="ft-input"><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></select>
        <textarea required minLength={10} maxLength={1000} rows={3} placeholder="What you observed and why it matters" aria-label="Explanation" value={form.explanation} onChange={(e) => setForm({ ...form, explanation: e.target.value })} className="ft-input" />
        <textarea required minLength={4} maxLength={400} rows={3} placeholder="Suggested action" aria-label="Suggested action" value={form.suggestedAction} onChange={(e) => setForm({ ...form, suggestedAction: e.target.value })} className="ft-input" />
        <button type="submit" disabled={!farmId} className="ft-btn-primary md:col-span-2">Publish</button>
      </form>
    </Panel>
  );
}

const CROP_NUMBERS: Array<[string, string]> = [
  ['growthDurationDays', 'Duration (days)'], ['tempMin', 'Temp min °C'], ['tempOptimalMin', 'Optimal temp min'], ['tempOptimalMax', 'Optimal temp max'], ['tempMax', 'Temp max °C'],
  ['moistureOptimalMin', 'Moisture min %'], ['moistureOptimalMax', 'Moisture max %'], ['phOptimalMin', 'pH min'], ['phOptimalMax', 'pH max'], ['waterRequirementMm', 'Water (mm)'],
  ['baselineYieldKgPerAcre', 'Baseline yield kg/ac'], ['yieldRangeMin', 'Yield range min'], ['yieldRangeMax', 'Yield range max'], ['defaultPricePerKgInr', 'Price ₹/kg'],
  ['estimatedSeedCostPerAcreInr', 'Seed ₹/ac'], ['estimatedFertilizerCostPerAcreInr', 'Fertilizer ₹/ac'], ['estimatedLabourCostPerAcreInr', 'Labour ₹/ac'],
];
const SOILS: SoilType[] = ['black_cotton', 'alluvial', 'sandy_loam', 'red_loam', 'clay_loam', 'sandy', 'saline'];
const SEASONS = ['kharif', 'rabi', 'zaid', 'annual'];

type CropDoc = Record<string, any>;

const newCrop = (): CropDoc => ({
  name: '', scientificName: '', color: '#738A52', imageUrl: '', suitableSoils: ['alluvial'], seasons: ['kharif'], growthDurationDays: 110,
  tempMin: 12, tempOptimalMin: 22, tempOptimalMax: 32, tempMax: 42, moistureOptimalMin: 40, moistureOptimalMax: 70, phOptimalMin: 6, phOptimalMax: 7.5,
  waterRequirementMm: 500, nutrientTarget: { n: 60, p: 30, k: 30 }, baselineYieldKgPerAcre: 800, yieldRangeMin: 500, yieldRangeMax: 1100,
  defaultPricePerKgInr: 30, estimatedSeedCostPerAcreInr: 2000, estimatedFertilizerCostPerAcreInr: 3500, estimatedLabourCostPerAcreInr: 6000,
  commonRisks: [], agronomicSourceNote: 'Illustrative default — verify with the local extension office.',
});

function CropAdmin() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<CropDoc | null>(null);
  const { data: crops = [] } = useQuery({ queryKey: ['crops', 'admin'], queryFn: async () => (await api.get('/crops')).data.data as CropDoc[] });
  const reload = () => void qc.invalidateQueries({ queryKey: ['crops'] });
  const set = (key: string, value: unknown) => setDraft((d) => ({ ...d!, [key]: value }));
  const toggle = (key: string, value: string) => set(key, draft![key].includes(value) ? draft![key].filter((x: string) => x !== value) : [...draft![key], value]);

  return (
    <Panel title="Crop database" subtitle="Changes apply to the simulation immediately." actions={<button type="button" className="ft-btn-primary" onClick={() => setDraft(newCrop())}>Add crop</button>}>
      {draft && (
        <form className="mb-5 p-4 rounded-md border border-line dark:border-darkline space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          const { _id, ...fields } = draft;
          if (_id) await api.patch(`/crops/${_id}`, fields);
          else await api.post('/crops', fields);
          setDraft(null);
          reload();
        }}>
          <div className="grid sm:grid-cols-4 gap-2">
            <label className="text-xs">Name<input required value={draft.name} onChange={(e) => set('name', e.target.value)} className="ft-input block" /></label>
            <label className="text-xs">Scientific name<input required value={draft.scientificName} onChange={(e) => set('scientificName', e.target.value)} className="ft-input block" /></label>
            <label className="text-xs">Colour<input type="color" value={draft.color} onChange={(e) => set('color', e.target.value)} className="block h-10 w-full" /></label>
            <label className="text-xs">Image URL (optional)<input type="url" value={draft.imageUrl ?? ''} onChange={(e) => set('imageUrl', e.target.value)} className="ft-input block" /></label>
            {CROP_NUMBERS.map(([key, label]) => (
              <label key={key} className="text-xs">{label}<input type="number" step="any" required value={draft[key]} onChange={(e) => set(key, Number(e.target.value))} className="ft-input block font-mono-num" /></label>
            ))}
            {(['n', 'p', 'k'] as const).map((k) => (
              <label key={k} className="text-xs">Nutrient {k.toUpperCase()} (kg/ha)<input type="number" min="0" required value={draft.nutrientTarget[k]} onChange={(e) => set('nutrientTarget', { ...draft.nutrientTarget, [k]: Number(e.target.value) })} className="ft-input block font-mono-num" /></label>
            ))}
          </div>
          {([['suitableSoils', SOILS], ['seasons', SEASONS]] as const).map(([key, options]) => (
            <fieldset key={key} className="flex flex-wrap gap-3 text-xs">
              <legend className="ft-label">{titleCase(key)}</legend>
              {options.map((o) => <label key={o} className="flex items-center gap-1"><input type="checkbox" checked={draft[key].includes(o)} onChange={() => toggle(key, o)} />{titleCase(o)}</label>)}
            </fieldset>
          ))}
          <label className="text-xs block">Common risks (comma separated)<input defaultValue={draft.commonRisks?.join(', ')} onBlur={(e) => set('commonRisks', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} className="ft-input block" /></label>
          <label className="text-xs block">Source note<input value={draft.agronomicSourceNote} onChange={(e) => set('agronomicSourceNote', e.target.value)} className="ft-input block" /></label>
          <div className="flex gap-2"><button type="submit" className="ft-btn-accent">Save crop</button><button type="button" className="ft-btn-secondary" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      )}
      <ul className="divide-y divide-line dark:divide-darkline">
        {crops.map((c) => (
          <li key={c._id} className="py-2 flex items-center gap-3 text-sm">
            <CropArt name={c.name} color={c.color} imageUrl={c.imageUrl || undefined} size={32} />
            <span className="flex-1">{c.name} <span className="text-xs text-muted italic">{c.scientificName}</span></span>
            <button type="button" className="text-xs underline" onClick={() => setDraft({ ...newCrop(), ...Object.fromEntries(Object.keys(newCrop()).filter((k) => c[k] !== undefined).map((k) => [k, c[k]])), _id: c._id })}>Edit</button>
            <button type="button" className="text-xs underline text-danger" onClick={async () => { if (!confirm(`Delete ${c.name}?`)) return; await api.delete(`/crops/${c._id}`); reload(); }}>Delete</button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const RULES: Array<[string, string, number, number, number]> = [
  ['alertCooldownMinutes', 'Alert cooldown (minutes)', 1, 1440, 1], ['evaporationFactor', 'Evaporation factor', 0.2, 3, 0.1],
  ['cropUptakeFactor', 'Crop water uptake factor', 0.2, 3, 0.1], ['rainChanceFactor', 'Rain chance factor', 0, 5, 0.1], ['heatAlertMarginC', 'Heat alert margin (°C)', 0, 15, 0.5],
];

function RulesAdmin() {
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const { data } = useQuery({ queryKey: ['admin-settings'], queryFn: async () => (await api.get('/admin/settings')).data.data as Record<string, number> });
  if (!data) return <LoadingScreen />;
  return (
    <Panel title="Simulation rules" subtitle="Applied on the next simulation tick for every farm.">
      {saved && <InlineBanner tone="success">Saved.</InlineBanner>}
      <form className="grid sm:grid-cols-3 gap-3 mt-2" onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        await api.patch('/admin/settings', Object.fromEntries(RULES.map(([k]) => [k, Number(form.get(k))])));
        await qc.invalidateQueries({ queryKey: ['admin-settings'] });
        setSaved(true);
      }}>
        {RULES.map(([key, label, min, max, step]) => (
          <label key={key} className="text-xs">{label}<input name={key} type="number" min={min} max={max} step={step} defaultValue={data[key]} required className="ft-input block font-mono-num" /></label>
        ))}
        <button type="submit" className="ft-btn-primary sm:col-span-3">Save rules</button>
      </form>
    </Panel>
  );
}

function LogsAdmin({ page, setPage }: { page: number; setPage: (p: number) => void }) {
  const { data: audit = [] } = useQuery({
    queryKey: ['admin-audit', page],
    queryFn: async () => (await api.get('/admin/audit-logs', { params: { page } })).data.data as Array<{ _id: string; action: string; resourceType: string; actorEmail?: string; createdAt: string }>,
  });
  const { data: system = [] } = useQuery({
    queryKey: ['admin-system-logs'],
    queryFn: async () => (await api.get('/admin/system-logs')).data.data as unknown[],
  });
  return (
    <div className="space-y-5">
      <Panel title="Security audit log" actions={
        <div className="flex items-center gap-2 text-xs">
          <button type="button" className="ft-btn-secondary !py-1 !text-xs" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          Page {page}
          <button type="button" className="ft-btn-secondary !py-1 !text-xs" disabled={audit.length < 50} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      }>
        <div className="space-y-1 text-xs font-mono max-h-96 overflow-auto">
          {audit.map((log) => (
            <div key={log._id} className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-line dark:border-darkline">
              <span><strong>{log.action}</strong> · {log.resourceType} ({log.actorEmail || 'system'})</span>
              <span className="text-muted">{new Date(log.createdAt).toLocaleString('en-IN')}</span>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="System log" subtitle="Recent server entries since the last restart">
        <pre className="text-[11px] max-h-80 overflow-auto whitespace-pre-wrap">{system.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') || 'No entries.'}</pre>
      </Panel>
    </div>
  );
}

export function AdminDashboardPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'crops' | 'rules' | 'logs'>('users');
  const [search, setSearch] = useState('');
  const [logPage, setLogPage] = useState(1);
  const me = useAuthStore((s) => s.user);
  const { data: analytics, isLoading } = useQuery({
    queryKey: ['admin-analytics'],
    queryFn: async () => (await api.get('/admin/analytics')).data.data,
  });

  const { data: users = [] } = useQuery({
    queryKey: ['admin-users', search],
    queryFn: async () => (await api.get('/admin/users', { params: { search } })).data.data,
  });

  const updateUser = async (id: string, patch: { role?: string; isActive?: boolean }) => {
    await api.patch(`/admin/users/${id}`, patch);
    void qc.invalidateQueries({ queryKey: ['admin-users'] });
    void qc.invalidateQueries({ queryKey: ['admin-analytics'] });
  };

  if (isLoading) return <LoadingScreen />;

  const c = analytics?.counts ?? {};

  return (
    <div className="space-y-6">
      <PageHeader title="Administrator Console" description="Platform analytics, RBAC user management, crop database stats, and security audit logs." badge={<span className="ft-badge bg-forest text-lime border-forest"><ShieldCheck className="w-3 h-3" /> Admin Only</span>} />

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <StatCard label="Users" value={c.users ?? 0} tone="forest" />
        <StatCard label="Farms" value={c.farms ?? 0} tone="forest" />
        <StatCard label="Plots" value={c.plots ?? 0} tone="water" />
        <StatCard label="Sensor Readings" value={c.readings ?? 0} tone="water" />
        <StatCard label="Crop Profiles" value={c.crops ?? 0} tone="amber" />
        <StatCard label="Audit Logs" value={c.auditLogs ?? 0} tone="forest" />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {([['users', 'Users'], ['crops', 'Crop database'], ['rules', 'Simulation rules'], ['logs', 'Logs']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={tab === id ? 'ft-btn-primary' : 'ft-btn-secondary'}>{label}</button>
        ))}
      </div>

      {tab === 'users' && (
      <div className="ft-panel p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">User &amp; Role Management</h3>
          <input aria-label="Search users" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} className="ft-input !w-64" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line dark:divide-darkline">
              {users.map((u: { _id: string; name: string; email: string; role: string; isActive: boolean }) => (
                <tr key={u._id}>
                  <td className="py-2.5 pr-3 font-medium">{u.name}</td>
                  <td className="py-2.5 pr-3 font-mono text-xs text-muted">{u.email}</td>
                  <td className="py-2.5 pr-3"><button type="button" disabled={u._id === me?.id} className="underline text-xs disabled:opacity-50" onClick={() => void updateUser(u._id, { isActive: !u.isActive })}>{u.isActive ? 'Active · deactivate' : 'Disabled · reactivate'}</button></td>
                  <td className="py-2.5">
                    <select aria-label={`Role of ${u.name}`} disabled={u._id === me?.id} value={u.role} onChange={(e) => void updateUser(u._id, { role: e.target.value })} className="ft-input !w-auto !py-1 text-xs">
                      <option value="farmer">Farmer</option>
                      <option value="expert">Expert</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      )}
      {tab === 'crops' && <CropAdmin />}
      {tab === 'rules' && <RulesAdmin />}
      {tab === 'logs' && <LogsAdmin page={logPage} setPage={setLogPage} />}
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sand dark:bg-darkbg text-center px-6 gap-4">
      <div className="font-mono text-6xl font-bold text-forest dark:text-lime">404</div>
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-sm text-muted max-w-md">The plot or page you requested does not exist on this digital farm.</p>
      <Link to="/" className="ft-btn-primary">Return to FarmTwin</Link>
    </div>
  );
}
