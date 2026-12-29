import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { InlineBanner, PageHeader, Panel, SimulatedBadge, StatCard } from '../components/UI';
import { api, downloadBlob } from '../services/api';
import { useFarm } from '../hooks/useFarm';
import { cn, formatInr, formatNumber, titleCase } from '../utils/format';
import { FarmGate, RecordForm, Records, Tag, useAction, useRecords, type Row } from './Records';
import { Chart, PlaybackBar, Table, usePlayback, usePlots } from './shared';

const day = (v: string) => new Date(v).toLocaleDateString('en-IN');
const moment = (v: string) => new Date(v).toLocaleString('en-IN');
const dash = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'number' ? formatNumber(v) : String(v));
const HEALTH: Record<string, string> = { optimal: 'bg-olive', moderate: 'bg-lime', stressed: 'bg-amber', critical: 'bg-danger' };

/* ───────────── Time machine ───────────── */
function Replay({ data }: { data: Row }) {
  const [speed, setSpeed] = useState(600);
  const snapshots: Row[] = data.snapshots;
  const play = usePlayback(snapshots.length, speed);
  const now = snapshots[play.frame];
  const since = play.frame ? snapshots[play.frame - 1].takenAt : '';
  const inFrame = (e: Row) => e.at > since && e.at <= now.takenAt;
  const events = [
    ...data.irrigations.filter(inFrame).map((e: Row) => ({ at: e.at, text: `Irrigation: ${formatNumber(e.liters)} L, moisture ${e.before}% → ${e.after}%` })),
    ...data.weather.filter(inFrame).map((e: Row) => ({ at: e.at, text: `Rain: ${e.rainfallMm} mm (simulated)` })),
    ...data.expenses.filter(inFrame).map((e: Row) => ({ at: e.at, text: `Expense: ${formatInr(e.amount)} — ${e.description}` })),
  ];
  const cols = Math.max(...now.plots.map((p: Row) => p.gridX + p.gridW), 1);
  const series = snapshots.slice(0, play.frame + 1).map((s) => ({
    time: day(s.takenAt), moisture: s.weather?.soilMoisture, temperature: s.weather?.airTemperature,
    growth: s.plots.length ? Math.round(s.plots.reduce((a: number, p: Row) => a + p.growthPercent, 0) / s.plots.length) : 0,
  }));
  return (
    <>
      <Panel title="Timeline" subtitle={`${moment(now.takenAt)} · simulated day ${now.simDay}${now.label ? ` · ${now.label}` : ''}`}
        actions={<select aria-label="Playback speed" className="ft-input !w-auto !py-1" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}><option value={1200}>0.5×</option><option value={600}>1×</option><option value={250}>2×</option><option value={100}>6×</option></select>}>
        <PlaybackBar play={play} length={snapshots.length} label={`${play.frame + 1} / ${snapshots.length}`} />
        <div className="grid gap-2 mt-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {now.plots.map((p: Row) => (
            <div key={p.plotId} className="rounded-md border border-line dark:border-darkline p-2 overflow-hidden" style={{ gridColumn: `${p.gridX + 1} / span ${p.gridW}`, gridRow: `${p.gridY + 1} / span ${p.gridH}` }}>
              <div className={cn('h-1.5 rounded-full mb-1 transition-all duration-300', HEALTH[p.health])} style={{ width: `${p.growthPercent}%` }} />
              <div className="text-sm font-semibold truncate">{p.name}</div>
              <div className="text-xs text-muted">{p.cropName} · {Math.round(p.growthPercent)}% · moisture {Math.round(p.moisture)}%</div>
            </div>
          ))}
        </div>
        <ul className="mt-3 text-xs space-y-1">{events.length ? events.slice(0, 8).map((e, i) => <li key={i}>{e.text}</li>) : <li className="text-muted">No irrigation, rain or expenses in this step.</li>}</ul>
      </Panel>
      <Panel title="History up to this moment"><Chart data={series} x="time" series={[['moisture', 'Soil moisture %'], ['temperature', 'Air °C'], ['growth', 'Growth %']]} /></Panel>
    </>
  );
}

function TimeMachine({ farmId }: { farmId: string }) {
  const run = useAction();
  const [range, setRange] = useState({ from: '', to: '' });
  const [mode, setMode] = useState('week');
  const params = Object.fromEntries(Object.entries(range).filter(([, v]) => v));
  const { data } = useRecords<Row>('/timeline', farmId, params);
  const { data: cmp } = useRecords<Row>('/timeline/compare', farmId, { mode });
  const rows: Array<[string, string]> = [['Avg soil moisture %', 'avgMoisture'], ['Avg air °C', 'avgTemperature'], ['Rainfall mm', 'rainfallMm'], ['Irrigation events', 'irrigationEvents'], ['Irrigation litres', 'irrigationLiters'], ['Expenses ₹', 'expensesInr'], ['Growth at end %', 'endGrowthPercent'], ['Stress at end', 'endStress']];
  const irrigations: Row[] = data?.irrigations ?? [];
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Time Machine" description="Replay recorded history. Replaying never changes the farm." badge={<SimulatedBadge label="Simulated history" />} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">From<input type="date" className="ft-input block" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="text-xs">To<input type="date" className="ft-input block" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <button type="button" className="ft-btn-secondary" onClick={() => void run(() => api.post('/timeline/snapshot', { farmId }), 'Snapshot saved.')}>Save snapshot now</button>
      </div>
      {data?.snapshots.length ? <Replay data={data} /> : <InlineBanner tone="info">No snapshots in this range yet. Start a simulation, or save a snapshot now.</InlineBanner>}
      {cmp && (
        <Panel title="Period comparison" actions={<select aria-label="Comparison" className="ft-input !w-auto !py-1" value={mode} onChange={(e) => setMode(e.target.value)}><option value="day">Today vs yesterday</option><option value="week">This week vs last week</option><option value="season">This season vs last season</option></select>}>
          <Table head={['Measure', 'Current', 'Previous']} rows={rows.map(([label, key]) => [label, dash(cmp.current[key]), dash(cmp.previous[key])])} />
        </Panel>
      )}
      {irrigations.length > 0 && (
        <Panel title="Before and after irrigation"><Table head={['When', 'Litres', 'Moisture before', 'Moisture after']} rows={irrigations.slice(0, 8).map((i) => [moment(i.at), formatNumber(i.liters), `${i.before}%`, `${i.after}%`])} /></Panel>
      )}
      {cmp?.disasters.length > 0 && (
        <Panel title="Before and after simulated disasters"><Table head={['Scenario', 'Yield kg', 'Water L', 'Profit']} rows={cmp!.disasters.map((d: Row) => [d.name, `${formatNumber(d.before.yieldKg)} → ${formatNumber(d.after.yieldKg)}`, `${formatNumber(d.before.waterLiters)} → ${formatNumber(d.after.waterLiters)}`, `${formatInr(d.before.profit)} → ${formatInr(d.after.profit)}`])} /></Panel>
      )}
    </div>
  );
}
export const TimeMachinePage = () => <FarmGate>{(id) => <TimeMachine farmId={id} />}</FarmGate>;

/* ───────────── Risk ───────────── */
const SEVERITY = { low: 'good', moderate: 'warn', high: 'bad' } as const;

function Risk({ farmId }: { farmId: string }) {
  const { data } = useRecords<Row>('/risks', farmId);
  const [shown, setShown] = useState('water_shortage');
  if (!data) return null;
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Risk Intelligence" description="Explainable rule-based scores. They are not probabilities." badge={<SimulatedBadge label="Rule-based" />} />
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {data.risks.map((r: Row) => (
          <Panel key={r.category} title={titleCase(r.category)} actions={<Tag tone={SEVERITY[r.severity as keyof typeof SEVERITY]}>{r.severity} {r.score}</Tag>}>
            <div className="h-1.5 rounded-full bg-line dark:bg-darkline mb-2"><div className={cn('h-full rounded-full', r.severity === 'high' ? 'bg-danger' : r.severity === 'moderate' ? 'bg-amber' : 'bg-olive')} style={{ width: `${r.score}%` }} /></div>
            <ul className="text-xs space-y-1">{r.factors.map((f: string) => <li key={f}>{f}</li>)}</ul>
            {r.plots.length > 0 && <p className="text-xs text-muted mt-1">Plots: {r.plots.join(', ')}</p>}
            {r.mitigation.length > 0 && <ul className="list-disc pl-4 text-xs text-muted mt-2">{r.mitigation.map((m: string) => <li key={m}>{m}</li>)}</ul>}
          </Panel>
        ))}
      </div>
      <Panel title="Trend" actions={<select aria-label="Risk category" className="ft-input !w-auto !py-1" value={shown} onChange={(e) => setShown(e.target.value)}>{data.risks.map((r: Row) => <option key={r.category} value={r.category}>{titleCase(r.category)}</option>)}</select>}>
        <Chart data={data.history} x="day" series={[[shown, 'Score']]} height={200} />
      </Panel>
      <Panel title="Evidence used">
        <Table head={['Input', 'Value']} rows={[
          ['Forecast maximum °C', dash(data.evidence.maxTempC)], ['Forecast rain mm (3 days)', dash(data.evidence.forecastRainMm)], ['Humidity %', dash(data.evidence.humidity)],
          ['Stored water L', dash(data.evidence.storedWaterLiters)], ['Estimated daily crop water need L', dash(data.evidence.dailyWaterNeedLiters)],
          ['Budget / spent', `${formatInr(data.evidence.budgetInr)} / ${formatInr(data.evidence.spentInr)}`], ['Overdue equipment', data.evidence.overdueEquipment.join(', ') || 'None'],
        ]} />
        <ul className="list-disc pl-5 text-xs text-muted mt-3">{data.assumptions.map((a: string) => <li key={a}>{a}</li>)}</ul>
      </Panel>
    </div>
  );
}
export const RiskPage = () => <FarmGate>{(id) => <Risk farmId={id} />}</FarmGate>;

/* ───────────── Benchmarking ───────────── */
const METRICS: Array<[string, string]> = [['areaAcres', 'Area (acres)'], ['yieldPerAcre', 'Est. yield kg/acre'], ['waterPerAcre', 'Water L/acre'], ['expensePerAcre', 'Expense ₹/acre'], ['profitPerAcre', 'Est. profit ₹/acre'], ['cropHealth', 'Crop health'], ['irrigationEfficiency', 'Irrigation efficiency %'], ['sustainability', 'Sustainability score']];

export function BenchmarkPage() {
  const run = useAction();
  const [crop, setCrop] = useState('');
  const [metric, setMetric] = useState('yieldPerAcre');
  const { data } = useQuery({ queryKey: ['records', '/benchmarks', crop], queryFn: async () => (await api.get('/benchmarks', { params: { crop } })).data.data as Row });
  const csv = () => {
    const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) && typeof v !== 'number' ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const lines = [['Farm', ...METRICS.map((m) => m[1])], ...data!.farms.map((f: Row) => [f.name, ...METRICS.map(([k]) => f[k])])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.map((l) => l.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'farm-benchmark.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-5">
      <PageHeader title="Multi-Farm Benchmarking" description="Compare your farms per acre, optionally for one crop." />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">Crop<select className="ft-input block" value={crop} onChange={(e) => setCrop(e.target.value)}><option value="">All crops</option>{['Wheat', 'Rice', 'Cotton', 'Groundnut', 'Maize', 'Bajra', 'Cumin', 'Onion', 'Tomato', 'Potato'].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="text-xs">Chart<select className="ft-input block" value={metric} onChange={(e) => setMetric(e.target.value)}>{METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <button type="button" className="ft-btn-secondary" disabled={!data?.farms.length} onClick={csv}>Download CSV</button>
      </div>
      {data && (
        <>
          <Panel title="Comparison"><Chart bar data={[...data.farms, ...(data.community ? [{ name: 'Community average', ...data.community }] : [])]} x="name" series={[[metric, METRICS.find((m) => m[0] === metric)![1]]]} /></Panel>
          <Panel title="All measures">
            <Table head={['Measure', ...data.farms.map((f: Row) => f.name), ...(data.community ? ['Community'] : [])]}
              rows={METRICS.map(([k, l]) => [l, ...data.farms.map((f: Row) => dash(f[k])), ...(data.community ? [dash(data.community[k])] : [])])} />
            <ul className="list-disc pl-5 text-xs text-muted mt-3">{data.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>
          </Panel>
          <Panel title="Community benchmarking" subtitle={`${data.communityCount} farm(s) share anonymised figures; averages appear from ${data.minimumCommunity}.`}>
            {data.farms.filter((f: Row) => f.isOwner).map((f: Row) => (
              <label key={f.farmId} className="flex items-center gap-2 text-sm mb-1">
                <input type="checkbox" checked={f.optIn} className="accent-forest" onChange={(e) => void run(() => api.patch('/benchmarks/opt-in', { farmId: f.farmId, optIn: e.target.checked }))} />
                Include {f.name} in anonymous community averages
              </label>
            ))}
          </Panel>
        </>
      )}
    </div>
  );
}

/* ───────────── Versions ───────────── */
const FIELDS = [
  { value: 'cropName', label: 'Crop', options: ['Wheat', 'Rice', 'Cotton', 'Groundnut', 'Maize', 'Bajra', 'Castor', 'Cumin', 'Onion', 'Tomato', 'Potato', 'Soybean', 'Chilli', 'Sugarcane'] },
  { value: 'irrigationMethod', label: 'Irrigation', options: ['drip', 'sprinkler', 'flood', 'manual'] },
  { value: 'soilType', label: 'Soil', options: ['black_cotton', 'alluvial', 'sandy_loam', 'red_loam', 'clay_loam', 'sandy', 'saline'] },
  { value: 'area', label: 'Area (plot unit)', options: null },
];

function Versions({ farmId }: { farmId: string }) {
  const run = useAction();
  const plots = usePlots(farmId);
  const { data: versions = [] } = useRecords<Row[]>('/versions', farmId);
  const [sides, setSides] = useState({ a: 'live', b: '' });
  const [picked, setPicked] = useState<string[]>([]);
  const [draft, setDraft] = useState({ plotId: '', field: 'cropName', value: '' });
  const b = sides.b || versions[0]?._id;
  const { data: diff } = useQuery({
    queryKey: ['records', '/versions/compare', farmId, sides.a, b],
    queryFn: async () => (await api.get('/versions/compare', { params: { farmId, a: sides.a, b } })).data.data as Row,
    enabled: Boolean(b),
  });
  useEffect(() => { setPicked([]); }, [sides.a, b]);
  const field = FIELDS.find((f) => f.value === draft.field)!;
  const options = [{ value: 'live', label: 'Live farm' }, ...versions.map((v) => ({ value: v._id, label: `${v.branch} / ${v.name}` }))];
  const branches = [...new Set(versions.map((v) => v.branch as string))];
  const mergeable = diff && sides.a === 'live' && b !== 'live';
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Version Control" description="Save versions and experiment in branches. The live farm changes only when you merge or restore." />
      <Panel title="Save a version" subtitle="Add one change to make an experiment; leave it empty to snapshot the current farm.">
        <RecordForm fields={[{ key: 'name', label: 'Version name', required: true }, { key: 'branch', label: 'Branch', initial: 'Original Farm' }, { key: 'notes', label: 'Notes' }, { key: 'fromVersionId', label: 'Start from (empty = live farm)', type: 'select', options: options.slice(1) }]}
          submitLabel="Save version"
          onSubmit={(v) => run(() => api.post('/versions', { farmId, ...v, edits: draft.plotId && draft.value ? [{ plotId: draft.plotId, field: draft.field, value: draft.field === 'area' ? Number(draft.value) : draft.value }] : [] }), 'Version saved.')} />
        <div className="grid sm:grid-cols-3 gap-3 mt-3">
          <label className="text-xs">Change plot<select className="ft-input block" value={draft.plotId} onChange={(e) => setDraft({ ...draft, plotId: e.target.value })}><option value="">No change</option>{plots.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select></label>
          <label className="text-xs">Parameter<select className="ft-input block" value={draft.field} onChange={(e) => setDraft({ ...draft, field: e.target.value, value: '' })}>{FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></label>
          <label className="text-xs">New value{field.options
            ? <select className="ft-input block" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })}><option value="">—</option>{field.options.map((o) => <option key={o} value={o}>{titleCase(o)}</option>)}</select>
            : <input type="number" step="any" min="0.05" className="ft-input block" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />}</label>
        </div>
      </Panel>
      {versions.length > 0 && (
        <Panel title="Compare" actions={<div className="flex gap-2">{(['a', 'b'] as const).map((k) => <select key={k} aria-label={k === 'a' ? 'Compare from' : 'Compare to'} className="ft-input !w-auto !py-1" value={k === 'a' ? sides.a : b} onChange={(e) => setSides({ ...sides, [k]: e.target.value })}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}</div>}>
          {diff && (
            <>
              <Table head={['Estimate', diff.a.name, diff.b.name]} rows={[['Yield kg', 'yieldKg'], ['Water L', 'waterLiters'], ['Expense ₹', 'expenseInr'], ['Profit ₹', 'profitInr']].map(([l, k]) => [l, formatNumber(diff.a.estimate[k]), formatNumber(diff.b.estimate[k])])} />
              <h4 className="text-xs font-mono uppercase text-muted mt-4 mb-1">Changed parameters</h4>
              {diff.changes.length === 0 ? <p className="text-sm text-muted">No differences.</p> : (
                <Table head={['', 'Plot', 'Parameter', 'From', 'To']} rows={diff.changes.map((c: Row) => {
                  const key = `${c.plotId}|${c.field}`;
                  return [mergeable && c.field !== 'plot' ? <input type="checkbox" aria-label={`Merge ${c.field} of ${c.plotName}`} className="accent-forest" checked={picked.includes(key)} onChange={() => setPicked((s) => s.includes(key) ? s.filter((x) => x !== key) : [...s, key])} /> : null, c.plotName, titleCase(c.field), dash(c.from), dash(c.to)];
                })} />
              )}
              {mergeable && picked.length > 0 && <button type="button" className="ft-btn-primary mt-3" onClick={() => confirm('Apply the selected changes to the live farm? A backup is saved first.') && void run(() => api.post(`/versions/${b}/merge`, { picks: picked.map((k) => ({ plotId: k.split('|')[0], field: k.split('|')[1] })) }), 'Merged.').then(() => setPicked([]))}>Merge selected into live farm</button>}
              <p className="text-xs text-muted mt-2">Estimates use catalogue averages per acre. Compare the live farm (left) with a version (right) to merge.</p>
            </>
          )}
        </Panel>
      )}
      {branches.map((branch) => (
        <Panel key={branch} title={branch}>
          <Table head={['Version', 'Saved', 'Notes', 'Est. profit', '']} rows={versions.filter((v) => v.branch === branch).map((v) => [v.name, moment(v.createdAt), v.notes ?? '', formatInr(v.estimate.profitInr),
            <span className="flex gap-2 justify-end">
              <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => confirm(`Restore "${v.name}" onto the live farm? A backup is saved first.`) && void run(() => api.post(`/versions/${v._id}/restore`), 'Restored.')}>Restore</button>
              <button type="button" className="text-xs text-danger underline" onClick={() => confirm(`Delete "${v.name}"?`) && void run(() => api.delete(`/versions/${v._id}`))}>Delete</button>
            </span>])} />
        </Panel>
      ))}
    </div>
  );
}
export const VersionsPage = () => <FarmGate>{(id) => <Versions farmId={id} />}</FarmGate>;

/* ───────────── Model evaluation ───────────── */
/** One observation per line: crop, acres, estimated kg (may be empty), actual kg. */
export function parseObservations(text: string) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line, i) => {
    const [cropName, area, est, actual] = line.split(',').map((v) => v?.trim());
    const row = { cropName, areaAcres: Number(area), estimatedYieldKg: est ? Number(est) : undefined, actualYieldKg: Number(actual) };
    if (!cropName || !actual || !Number.isFinite(row.areaAcres) || !Number.isFinite(row.actualYieldKg)) throw new Error(`Line ${i + 1} is not "crop, acres, estimated, actual"`);
    return row;
  });
}

function Evaluation({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: sets = [] } = useRecords<Row[]>('/evaluation-datasets', farmId);
  const { data: runs = [] } = useRecords<Row[]>('/evaluations', farmId);
  const [csv, setCsv] = useState('');
  const [selected, setSelected] = useState('');
  const current = runs.find((r) => r._id === selected) ?? runs[0];
  return (
    <div className="space-y-5">
      <PageHeader title="Model Evaluation Center" description="Scores are computed only from the observations you provide." />
      <Panel title="Datasets" subtitle="Label each set honestly: training, validation, observed or simulated.">
        <textarea aria-label="Observations" rows={3} className="ft-input block mb-2 font-mono text-xs" placeholder={'Cotton, 3, 1800, 1650\nWheat, 2, , 3100'} value={csv} onChange={(e) => setCsv(e.target.value)} />
        <RecordForm fields={[{ key: 'name', label: 'Dataset name', required: true }, { key: 'kind', label: 'Kind', type: 'select', required: true, initial: 'validation', options: ['training', 'validation', 'observed', 'simulated'] }]}
          submitLabel="Add dataset" onSubmit={async (v) => { const ok = await run(async () => api.post('/evaluation-datasets', { farmId, ...v, rows: parseObservations(csv) }), 'Dataset saved.'); if (ok) setCsv(''); return ok; }} />
        <ul className="text-sm mt-3">{sets.map((s) => <li key={s._id} className="flex justify-between py-1"><span>{s.name} <Tag>{s.kind}</Tag> {s.rows.length} rows</span><button type="button" className="text-xs text-danger underline" onClick={() => void run(() => api.delete(`/evaluation-datasets/${s._id}`))}>Delete</button></li>)}</ul>
      </Panel>
      <Panel title="Run an evaluation">
        <RecordForm fields={[{ key: 'name', label: 'Evaluation name', required: true }, { key: 'datasetId', label: 'Data', type: 'select', required: true, initial: 'harvests', options: [{ value: 'harvests', label: 'Recorded harvests (actual)' }, ...sets.map((s) => ({ value: s._id, label: `${s.name} (${s.kind})` }))] }]}
          submitLabel="Evaluate" onSubmit={(v) => run(() => api.post('/evaluations', { farmId, ...v }), 'Evaluated.')} />
      </Panel>
      {runs.length > 0 && <div className="flex flex-wrap gap-2">{runs.map((r) => <button key={r._id} type="button" className={cn(current._id === r._id ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')} onClick={() => setSelected(r._id)}>{r.name}</button>)}</div>}
      {current && (
        <>
          <Panel title="Model versions compared" subtitle={`${current.datasetName} · ${current.datasetKind} data`}>
            <Table head={['Model', 'Version', 'n', 'MAE kg', 'RMSE kg', 'Bias kg', 'MAPE %']} rows={current.results.map((m: Row) => [m.label, m.version, m.metrics?.n ?? 0, dash(m.metrics?.mae), dash(m.metrics?.rmse), dash(m.metrics?.bias), dash(m.metrics?.mape)])} />
            {current.datasetKind === 'training' && <p className="text-xs text-amber mt-2">Scores on training data overstate accuracy on new seasons.</p>}
          </Panel>
          {current.results.filter((m: Row) => m.points.length).map((m: Row) => (
            <Panel key={m.version} title={`Residuals: ${m.label}`} subtitle="Estimate minus actual, kg"><Chart bar data={m.points.map((p: Row, i: number) => ({ ...p, n: `${p.cropName} ${i + 1}` }))} x="n" series={[['residual', 'Residual kg']]} height={180} /></Panel>
          ))}
          <Panel title="Data quality"><Table head={['Check', 'Count']} rows={Object.entries(current.quality).map(([k, v]) => [titleCase(k.replace(/([A-Z])/g, ' $1')), String(v)])} /></Panel>
        </>
      )}
    </div>
  );
}
export const EvaluationPage = () => <FarmGate>{(id) => <Evaluation farmId={id} />}</FarmGate>;

/* ───────────── Passport ───────────── */
function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { void QRCode.toDataURL(url, { margin: 1, width: 160 }).then(setSrc); }, [url]);
  return src ? <img src={src} width={160} height={160} alt="QR code for the public passport link" className="rounded-md border border-line" /> : null;
}

function Passport({ farmId }: { farmId: string }) {
  const run = useAction();
  const farm = useFarm(farmId).data as Row | undefined;
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Digital Passport" description="A sealed record you can share by link or QR code. It is not an official certification." />
      <InlineBanner tone="info">The public page shows crops, soil tests, water, inputs and harvests. It leaves out your name, location coordinates, workers and money.</InlineBanner>
      <Records title="Passports" endpoint="/passports" farmId={farmId} editable={false}
        fields={[{ key: 'title', label: 'Title', required: true, initial: farm ? `${farm.name} season record` : '' }, { key: 'expiresInDays', label: 'Link valid (days)', type: 'number', min: 1, max: 365, initial: 90 }]}
        columns={[
          { label: 'Title', render: (r) => <>{r.title}<div className="text-xs text-muted">{day(r.createdAt)} · expires {day(r.expiresAt)}</div></> },
          { label: 'Integrity', render: (r) => <><Tag tone={r.verified ? 'good' : 'bad'}>{r.verified ? 'Verified' : 'Altered'}</Tag> {r.revoked ? <Tag tone="bad">Revoked</Tag> : r.expired ? <Tag tone="warn">Expired</Tag> : null}</> },
          { label: 'Share', render: (r) => (r.token && !r.revoked && !r.expired ? <><Qr url={`${location.origin}/passport/${r.token}`} /><a className="text-xs underline" href={`/passport/${r.token}`} target="_blank" rel="noreferrer">Open public page</a></> : '—') },
        ]}
        actions={(r) => (
          <>
            <button type="button" className="text-xs underline mr-2" onClick={() => void run(() => downloadBlob(`/passports/${r._id}/pdf`, 'farm-passport.pdf'))}>PDF</button>
            {!r.revoked && <button type="button" className="text-xs underline mr-2" onClick={() => void run(() => api.post(`/passports/${r._id}/revoke`), 'Link revoked.')}>Revoke</button>}
          </>
        )} />
    </div>
  );
}
export const PassportPage = () => <FarmGate>{(id) => <Passport farmId={id} />}</FarmGate>;
