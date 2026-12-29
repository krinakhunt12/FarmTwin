import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bookmark,
  Check,
  CloudSun,
  Download,
  FileText,
  Sparkles,
  Trash2,
  Wind,
} from 'lucide-react';
import { api, downloadBlob } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';
import {
  EmptyState,
  InlineBanner,
  LoadingScreen,
  PageHeader,
  SimulatedBadge,
  StatCard,
  StatusBadge,
  Panel,
} from '../components/UI';
import { useFarm } from '../hooks/useFarm';
import { formatDateShort, titleCase } from '../utils/format';

export function WeatherPage() {
  const { selectedFarmId } = useUIStore();
  const [mode, setMode] = useState<'simulated' | 'real'>('simulated');

  const { data, isLoading } = useQuery({
    queryKey: ['weather', selectedFarmId, mode],
    queryFn: async () => (await api.get(`/weather/${selectedFarmId}?mode=${mode}`)).data.data,
    enabled: Boolean(selectedFarmId),
  });

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to inspect weather conditions." />;
  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Weather Monitoring"
        description="Toggle between simulated microclimate mode and real Open-Meteo API forecast with automatic fallback."
        badge={<SimulatedBadge label={data?.mode === 'real' ? 'Live Open-Meteo' : 'Simulated Fallback'} />}
        actions={
          <div className="flex border border-line dark:border-darkline rounded-md overflow-hidden">
            <button type="button" onClick={() => setMode('simulated')} className={`px-3 py-2 text-xs font-medium ${mode === 'simulated' ? 'bg-forest text-white' : 'bg-surface dark:bg-darksurface'}`}>Simulated</button>
            <button type="button" onClick={() => setMode('real')} className={`px-3 py-2 text-xs font-medium ${mode === 'real' ? 'bg-forest text-white' : 'bg-surface dark:bg-darksurface'}`}>Real API</button>
          </div>
        }
      />

      <InlineBanner tone="info">
        Source: <strong>{data?.source}</strong> · Recorded: {formatDateShort(data?.recordedAt)}
      </InlineBanner>

      {data?.heatwaveWarning && <InlineBanner tone="danger">Heatwave conditions: irrigate in the early morning or evening and watch for crop stress.</InlineBanner>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Temperature" value={data?.temperatureC ?? 0} decimals={1} suffix="°C" tone="amber" icon={<CloudSun className="w-4 h-4" />} />
        <StatCard label="Humidity" value={data?.humidityPercent ?? 0} suffix="%" tone="water" />
        <StatCard label="Wind Speed" value={data?.windSpeedKmh ?? 0} decimals={1} suffix=" km/h" tone="forest" icon={<Wind className="w-4 h-4" />} />
        <StatCard label="Rain Probability" value={data?.rainProbabilityPercent ?? 0} suffix="%" tone="water" />
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-7 gap-3">
        {(data?.forecast ?? []).map((f: { date: string; tempMinC: number; tempMaxC: number; rainProbabilityPercent: number; rainfallMm: number }) => (
          <div key={f.date} className="ft-panel p-4 text-center space-y-1.5">
            <div className="text-xs font-mono text-muted">{f.date.slice(5)}</div>
            <div className="font-mono-num text-sm font-bold">{f.tempMaxC}° / {f.tempMinC}°</div>
            <div className="text-[11px] font-mono text-water">Rain {f.rainProbabilityPercent}%</div>
            <div className="text-[10px] text-muted">{f.rainfallMm} mm</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RecommendationsPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();

  const { data: recs = [], isLoading } = useQuery({
    queryKey: ['recommendations', selectedFarmId],
    queryFn: async () => (await api.get(`/recommendations${selectedFarmId ? `?farmId=${selectedFarmId}` : ''}`)).data.data,
  });

  const { data: farm } = useFarm(selectedFarmId);

  const updateStatus = async (id: string, status: string) => {
    await api.patch(`/recommendations/${id}/status`, { status });
    void qc.invalidateQueries({ queryKey: ['recommendations'] });
  };

  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader title="Intelligent Recommendations" description="Rule-based and expert suggestions tied to supporting telemetry values. Unsafe chemical dosages are never generated." />

      {recs.length === 0 ? (
        <EmptyState icon={<Sparkles className="w-5 h-5" />} title="All clear" description="No active recommendations for this farm right now." />
      ) : (
        <div className="space-y-3">
          {recs.map((r: { _id: string; ruleId: string; title: string; explanation: string; suggestedAction: string; severity: string; status: string; source: string; createdAt: string; plotId?: string; supportingValues?: Record<string, number | string> }) => (
            <div key={r._id} className="ft-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <StatusBadge status={r.severity} />
                  <span className="text-[11px] font-mono text-muted">{r.ruleId}</span>
                  <span className="text-[11px] font-mono uppercase text-olive">{r.source}</span>
                  <StatusBadge status={r.status} />
                </div>
                <h3 className="font-semibold">{r.title}</h3>
                <p className="text-xs text-muted">{r.explanation}</p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(r.supportingValues ?? {}).map(([k, v]) => <span key={k} className="ft-badge font-mono-num border-line dark:border-darkline">{k}: {String(v)}</span>)}
                </div>
                <p className="text-[11px] text-muted">
                  {farm?.name}{r.plotId ? ` · ${farm?.plots?.find((p: { _id: string }) => p._id === r.plotId)?.name ?? 'Plot'}` : ''} · {new Date(r.createdAt).toLocaleString('en-IN')}
                </p>
                <p className="text-xs font-medium text-forest dark:text-lime">Suggested Action: {r.suggestedAction}</p>
              </div>
              {r.status !== 'resolved' && r.status !== 'dismissed' && (
                <div className="flex items-center gap-2 shrink-0">
                  {r.status === 'active' && <button type="button" onClick={() => updateStatus(r._id, 'read')} className="ft-btn-secondary !py-1.5 !text-xs">Mark read</button>}
                  <button type="button" onClick={() => updateStatus(r._id, 'resolved')} className="ft-btn-primary !py-1.5 !text-xs">
                    <Check className="w-3.5 h-3.5" /> Resolve
                  </button>
                  <button type="button" onClick={() => updateStatus(r._id, 'dismissed')} className="ft-btn-secondary !py-1.5 !text-xs">
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function NotificationsPage() {
  const qc = useQueryClient();
  const [severity, setSeverity] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', severity],
    queryFn: async () => (await api.get(`/notifications${severity ? `?severity=${severity}` : ''}`)).data.data,
  });

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    void qc.invalidateQueries({ queryKey: ['notifications-count'] });
  };

  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts & Notifications"
        description={`${data?.unreadCount ?? 0} unread alerts with cooldown-based deduplication.`}
        actions={
          <button type="button" onClick={markAllRead} className="ft-btn-secondary">Mark All Read</button>
        }
      />

      <div className="flex gap-2">
        {['', 'info', 'warning', 'critical'].map((s) => (
          <button
            key={s || 'all'}
            type="button"
            onClick={() => setSeverity(s)}
            className={`px-3 py-1.5 text-xs rounded border capitalize ${severity === s ? 'bg-forest text-white border-forest' : 'bg-surface border-line'}`}
          >
            {s || 'All'}
          </button>
        ))}
      </div>

      <div className="space-y-2.5">
        {(data?.items ?? []).map((n: { _id: string; title: string; message: string; severity: string; isRead: boolean; createdAt: string }) => (
          <div key={n._id} className={`ft-panel p-4 flex items-start justify-between gap-3 ${!n.isRead ? 'border-l-4 border-l-forest dark:border-l-lime' : ''}`}>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Bell className="w-3.5 h-3.5 text-muted" />
                <StatusBadge status={n.severity} />
                <span className="text-[11px] font-mono text-muted">{formatDateShort(n.createdAt)}</span>
              </div>
              <div className="text-sm font-semibold">{n.title}</div>
              <div className="text-xs text-muted">{n.message}</div>
            </div>
            {!n.isRead && (
              <button type="button" className="ft-btn-secondary !py-1 !text-xs shrink-0" onClick={async () => {
                await api.patch(`/notifications/${n._id}/read`);
                void qc.invalidateQueries({ queryKey: ['notifications'] });
                void qc.invalidateQueries({ queryKey: ['notifications-count'] });
              }}>Mark read</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReportsPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const { data: history = [] } = useQuery({
    queryKey: ['reports'],
    queryFn: async () => (await api.get('/reports')).data.data,
  });

  const exportTypes = [
    { type: 'farm_health', title: 'Farm Health Report', desc: 'Plots, crop stages, moisture, tank reserve & summary.' },
    { type: 'soil_condition', title: 'Soil Condition Report', desc: 'Moisture, pH, temperature & NPK readings snapshot.' },
    { type: 'expenses', title: 'Farming Expense Report', desc: 'Full INR expense ledger & category breakdown.' },
    { type: 'yield_estimation', title: 'Yield Estimation Report', desc: 'Heuristic yield ranges & environmental adjustments.' },
    { type: 'crop_growth', title: 'Crop Growth Report', desc: 'Stages, progress, stress and expected harvest dates.' },
    { type: 'irrigation', title: 'Irrigation Report', desc: 'Logged water use by plot and method.' },
    { type: 'scenario_comparison', title: 'Scenario Comparison Report', desc: 'Saved What-If scenarios against the baseline.' },
    { type: 'seasonal_performance', title: 'Seasonal Performance Report', desc: 'Season-level yield, water, cost and revenue summary.' },
  ];

  const handleDownload = async (type: string, format: 'pdf' | 'csv') => {
    if (!selectedFarmId) return;
    await downloadBlob(`/reports/export/${selectedFarmId}?type=${type}&format=${format}`, `farmtwin-${type}.${format}`);
    void qc.invalidateQueries({ queryKey: ['reports'] });
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to generate PDF or CSV reports." />;

  return (
    <div className="space-y-6">
      <PageHeader title="Reports & Export" description="Download structured PDF and CSV exports stamped with simulated-data disclaimers." />

      <div className="grid md:grid-cols-2 gap-4">
        {exportTypes.map((r) => (
          <div key={r.type} className="ft-panel p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 font-semibold"><FileText className="w-4 h-4 text-forest dark:text-lime" /> {r.title}</div>
              <p className="text-xs text-muted mt-1">{r.desc}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => handleDownload(r.type, 'pdf')} className="ft-btn-primary !py-2 !text-xs flex-1">
                <Download className="w-3.5 h-3.5" /> Download PDF
              </button>
              <button type="button" onClick={() => handleDownload(r.type, 'csv')} className="ft-btn-secondary !py-2 !text-xs flex-1">
                <Download className="w-3.5 h-3.5" /> Download CSV
              </button>
            </div>
          </div>
        ))}
      </div>

      {history.length > 0 && (
        <div className="ft-panel p-5">
          <h3 className="text-sm font-semibold mb-3">Recent Downloads</h3>
          <div className="space-y-2 text-xs">
            {history.map((h: { _id: string; title: string; format: string; createdAt: string }) => (
              <div key={h._id} className="flex items-center justify-between py-2 border-b border-line dark:border-darkline last:border-0">
                <span>{h.title}</span>
                <span className="font-mono uppercase text-muted">{h.format} · {formatDateShort(h.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const CATEGORIES = ['crop_cultivation', 'soil_management', 'irrigation', 'sustainable_farming', 'seasonal_planning', 'agtech', 'budgeting'];

interface Article {
  _id: string; title: string; summary: string; content: string; category: string; language: string; authorName: string; authorId?: string;
}

export function KnowledgeCenterPage() {
  const { user, setUser } = useAuthStore();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [editing, setEditing] = useState<Article | null>(null);

  const { data: articles = [], isLoading } = useQuery({
    queryKey: ['knowledge', search, language, category, bookmarkedOnly],
    queryFn: async () => (await api.get('/knowledge', { params: { search, language, category, bookmarked: bookmarkedOnly || undefined } })).data.data as Article[],
  });
  const reload = () => void qc.invalidateQueries({ queryKey: ['knowledge'] });

  const toggleBookmark = async (id: string) => {
    await api.post(`/knowledge/${id}/bookmark`);
    setUser((await api.get('/auth/me')).data.data);
    reload();
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Agricultural Knowledge Center" description="Searchable multilingual guides covering irrigation, soil care, budgeting, and sustainable farming." />

      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search articles, tags..." aria-label="Search articles" className="ft-input max-w-sm" />
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="ft-input !w-auto">
          <option value="">All Categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
        </select>
        <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)} className="ft-input !w-auto">
          <option value="">All Languages</option>
          <option value="en">English</option>
          <option value="hi">Hindi (हिंदी)</option>
          <option value="gu">Gujarati (ગુજરાતી)</option>
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bookmarkedOnly} onChange={(e) => setBookmarkedOnly(e.target.checked)} className="accent-forest" /> Bookmarked only</label>
      </div>

      {editing && (
        <form className="ft-panel p-5 space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          await api.patch(`/knowledge/${editing._id}`, { title: editing.title, summary: editing.summary, content: editing.content, category: editing.category });
          setEditing(null);
          reload();
        }}>
          <input aria-label="Title" required minLength={4} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} className="ft-input" />
          <input aria-label="Summary" required minLength={10} value={editing.summary} onChange={(e) => setEditing({ ...editing, summary: e.target.value })} className="ft-input" />
          <textarea aria-label="Content" required minLength={20} rows={8} value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} className="ft-input" />
          <div className="flex gap-2"><button type="submit" className="ft-btn-primary">Save Changes</button><button type="button" className="ft-btn-secondary" onClick={() => setEditing(null)}>Cancel</button></div>
        </form>
      )}

      {isLoading ? <LoadingScreen /> : articles.length === 0 ? <EmptyState title="No data yet" description="No articles match these filters." /> : (
        <div className="grid md:grid-cols-2 gap-4">
          {articles.map((a) => {
            const bookmarked = user?.bookmarkedArticles?.includes(a._id);
            const canEdit = user?.role === 'admin' || (user?.role === 'expert' && a.authorId === user.id);
            return (
              <article key={a._id} className="ft-panel p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex gap-2">
                    <span className="ft-badge bg-sand text-forest border-line">{titleCase(a.category)}</span>
                    <span className="ft-badge bg-surface text-muted border-line uppercase">{a.language}</span>
                  </div>
                  <button type="button" aria-pressed={bookmarked} aria-label="Bookmark" onClick={() => toggleBookmark(a._id)} className={bookmarked ? 'text-forest dark:text-lime' : 'text-muted'}>
                    <Bookmark className="w-4 h-4" fill={bookmarked ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <h3 className="text-lg font-bold" lang={a.language}>{a.title}</h3>
                <p className="text-sm text-muted" lang={a.language}>{a.summary}</p>
                <details className="text-xs text-muted pt-2 border-t border-line dark:border-darkline">
                  <summary className="cursor-pointer font-semibold text-forest dark:text-lime">Read full guide</summary>
                  <p className="mt-2 whitespace-pre-line leading-relaxed" lang={a.language}>{a.content}</p>
                </details>
                <div className="flex items-center justify-between text-[11px] font-mono text-muted">
                  <span>By {a.authorName}</span>
                  {canEdit && (
                    <span className="flex gap-3">
                      <button type="button" className="underline" onClick={() => setEditing(a)}>Edit</button>
                      <button type="button" className="underline text-danger" onClick={async () => { if (!confirm(`Delete "${a.title}"?`)) return; await api.delete(`/knowledge/${a._id}`); reload(); }}>Delete</button>
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { user, setUser, clearSession } = useAuthStore();
  const { language, setLanguage, lowPerf2D, setLowPerf2D } = useUIStore();
  const qc = useQueryClient();
  const [name, setName] = useState(user?.name ?? '');
  const [region, setRegion] = useState(user?.region ?? 'Gujarat, India');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const prefs = user?.notificationPrefs ?? { inApp: true, email: false, criticalOnly: false };

  const { data: sessions = [] } = useQuery({
    queryKey: ['sessions'],
    queryFn: async () => (await api.get('/auth/sessions')).data.data as Array<{ familyId: string; userAgent?: string; ipAddress?: string; createdAt: string }>,
  });

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.patch('/users/profile', { name, region, language });
    setUser(res.data.data);
    setMsg('Profile preferences saved.');
  };

  const setPref = async (key: 'inApp' | 'email' | 'criticalOnly', value: boolean) => {
    const res = await api.patch('/users/preferences', { notificationPrefs: { ...prefs, [key]: value } });
    setUser(res.data.data);
  };

  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirm('Permanently delete your account and all farm data? This cannot be undone.')) return;
    await api.delete('/users/account', { data: { password } });
    clearSession();
    qc.clear();
    window.location.href = '/';
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Account & Preferences" description="Profile, language, alerts, signed-in devices and account removal." />
      {msg && <InlineBanner tone="success">{msg}</InlineBanner>}
      {user && !user.emailVerified && (
        <InlineBanner tone="warning">
          {user.email} is not verified.{' '}
          <button type="button" className="underline" onClick={async () => { await api.post('/auth/resend-verification'); setMsg('Verification email requested. If email is not configured on this server, ask the administrator.'); }}>Send verification email</button>
        </InlineBanner>
      )}

      <form onSubmit={saveProfile} className="ft-panel p-6 space-y-4">
        <label className="ft-label">Full Name<input value={name} onChange={(e) => setName(e.target.value)} className="ft-input" /></label>
        <label className="ft-label">Region<input value={region} onChange={(e) => setRegion(e.target.value)} className="ft-input" /></label>
        <label className="ft-label">Preferred Language
          <select value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'gu')} className="ft-input">
            <option value="en">English</option><option value="hi">Hindi (हिंदी)</option><option value="gu">Gujarati (ગુજરાતી)</option>
          </select>
        </label>
        <label className="flex items-center gap-2.5 text-sm cursor-pointer pt-2">
          <input type="checkbox" checked={lowPerf2D} onChange={(e) => setLowPerf2D(e.target.checked)} className="accent-forest" />
          Use lightweight 2D field preview instead of 3D WebGL
        </label>
        <button type="submit" className="ft-btn-primary">Save Preferences</button>
      </form>

      <Panel title="Alert preferences">
        <div className="space-y-2 text-sm">
          {([['inApp', 'In-app notifications'], ['email', 'Email alerts (needs email configured on the server)'], ['criticalOnly', 'Only critical alerts']] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2.5"><input type="checkbox" checked={prefs[key]} onChange={(e) => void setPref(key, e.target.checked)} className="accent-forest" />{label}</label>
          ))}
        </div>
      </Panel>

      <Panel title="Signed-in sessions">
        <ul className="divide-y divide-line dark:divide-darkline text-xs">
          {sessions.map((x) => (
            <li key={x.familyId} className="py-2 flex items-center justify-between gap-3">
              <span className="min-w-0"><span className="block truncate">{x.userAgent ?? 'Unknown device'}</span><span className="text-muted">{x.ipAddress} · {new Date(x.createdAt).toLocaleString('en-IN')}</span></span>
              <button type="button" className="underline text-danger shrink-0" onClick={async () => { await api.delete(`/auth/sessions/${x.familyId}`); void qc.invalidateQueries({ queryKey: ['sessions'] }); }}>Sign out</button>
            </li>
          ))}
        </ul>
      </Panel>

      <form onSubmit={deleteAccount} className="ft-panel p-6 border-danger/40 space-y-3">
        <h3 className="text-sm font-semibold text-danger">Danger Zone</h3>
        <p className="text-xs text-muted">Deleting your account permanently removes your farms, plots, simulated sensor readings, and expense records.</p>
        <label className="ft-label">Current password<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className="ft-input max-w-xs" autoComplete="current-password" /></label>
        <button type="submit" className="ft-btn-secondary !text-danger"><Trash2 className="w-4 h-4" /> Delete My Account</button>
      </form>
    </div>
  );
}
