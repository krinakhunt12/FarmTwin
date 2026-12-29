import { useEffect, useState } from 'react';
import { api, downloadBlob } from '../services/api';
import { PageHeader, Panel, SimulatedBadge, StatCard, InlineBanner } from '../components/UI';
import { formatDateShort, formatNumber, titleCase } from '../utils/format';
import { FarmGate, RecordForm, Records, Tag, today, useAction, useRecords, type Row } from './Records';
import { Chart, Scenarios, Table, usePlotOptions } from './shared';

/* ───────────── Drones ───────────── */
function FlightMap({ mission }: { mission: Row }) {
  const side = mission.plan.sideM;
  const points: Row[] = mission.plan.waypoints;
  const path = points.map((p) => `${p.x},${p.y}`).join(' ');
  // Position along the path at the mission's progress.
  let left = (mission.progressPercent / 100) * mission.plan.distanceM;
  let at = points[0];
  for (let i = 1; i < points.length && left > 0; i++) {
    const a = points[i - 1];
    const b = points[i];
    const leg = Math.hypot(b.x - a.x, b.y - a.y);
    const f = Math.min(1, left / (leg || 1));
    at = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    left -= leg;
  }
  const pad = side * 0.05;
  return (
    <svg viewBox={`${-pad} ${-pad} ${side + 2 * pad} ${side + 2 * pad}`} className="w-full max-w-md rounded-md border border-line bg-sand dark:bg-darkbg" role="img" aria-label={`Flight path, ${mission.progressPercent}% flown`}>
      {mission.report?.cells.map((v: number, i: number) => <rect key={i} x={(i % 6) * (side / 6)} y={Math.floor(i / 6) * (side / 6)} width={side / 6} height={side / 6} fill={v > 66 ? '#738A52' : v > 40 ? '#E6A23C' : '#D9534F'} opacity={0.45} />)}
      <polyline points={path} fill="none" stroke="#4C9ED9" strokeWidth={side / 150} />
      <circle cx={at.x} cy={at.y} r={side / 45} fill="#183D2B" style={{ transition: 'all 0.6s linear' }} />
    </svg>
  );
}

function Drones({ farmId }: { farmId: string }) {
  const run = useAction();
  const plots = usePlotOptions(farmId);
  const { data: drones = [] } = useRecords<Row[]>('/drones', farmId);
  const { data: missions = [], refetch } = useRecords<Row[]>('/drone-missions', farmId);
  const [selected, setSelected] = useState('');
  const current = missions.find((m) => m._id === selected) ?? missions[0];
  const flying = missions.filter((m) => m.status === 'running').map((m) => m._id).join();

  useEffect(() => {
    if (!flying) return;
    const timer = setInterval(async () => {
      await Promise.all(flying.split(',').map((id) => api.post(`/drone-missions/${id}/sync`).catch(() => undefined)));
      await refetch();
    }, 700);
    return () => clearInterval(timer);
  }, [flying, refetch]);

  const act = (action: string) => run(() => api.post(`/drone-missions/${current._id}/${action}`));
  const droneName = (id: string) => drones.find((d) => d._id === id)?.name;
  const plotName = (id: string) => plots.find((p) => p.value === id)?.label;

  return (
    <div className="space-y-5">
      <PageHeader title="Drone Mission Center" description="Plan virtual survey flights. No real hardware is controlled; ten simulated seconds pass each second." badge={<SimulatedBadge label="Virtual Flights" />} />
      <Records title="Virtual drones" endpoint="/drones" farmId={farmId}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'batteryPercent', label: 'Battery %', type: 'number', initial: 100 }, { key: 'batteryMinutes', label: 'Flight time (min)', type: 'number', initial: 25 }, { key: 'speedMs', label: 'Speed (m/s)', type: 'number', initial: 6 }, { key: 'swathM', label: 'Scan width (m)', type: 'number', initial: 12 }]}
        columns={[{ label: 'Drone', render: (d) => d.name }, { label: 'Battery', render: (d) => `${d.batteryPercent}%` }, { label: 'Endurance', render: (d) => `${d.batteryMinutes} min` }, { label: 'Scan width', render: (d) => `${d.swathM} m` }]} />
      <Panel title="Schedule a mission">
        <RecordForm submitLabel="Schedule" onSubmit={(v) => run(async () => { const res = await api.post('/drone-missions', { farmId, ...v }); setSelected(res.data.data._id); }, 'Mission scheduled.')}
          fields={[{ key: 'droneId', label: 'Drone', type: 'select', required: true, options: drones.map((d) => ({ value: d._id, label: d.name })) }, { key: 'plotId', label: 'Plot', type: 'select', required: true, options: plots },
            { key: 'kind', label: 'Inspection', type: 'select', required: true, initial: 'health', options: ['health', 'irrigation', 'pest'] }, { key: 'scheduledAt', label: 'Date', type: 'date', initial: today }]} />
      </Panel>
      {current && (
        <div className="grid lg:grid-cols-2 gap-5">
          <Panel title={`${titleCase(current.kind)} inspection — ${current.status}`} subtitle={`${current.plan.waypoints.length} waypoints · ${current.plan.distanceM} m · about ${Math.ceil(current.plan.durationSeconds / 60)} min · ${current.plan.batteryUsePercent}% battery`}>
            <FlightMap mission={current} />
            <div className="h-2 rounded bg-line dark:bg-darkline my-3" role="progressbar" aria-valuenow={current.progressPercent} aria-label="Mission progress"><div className="h-full rounded bg-olive transition-all" style={{ width: `${current.progressPercent}%` }} /></div>
            <div className="flex flex-wrap gap-2">
              {current.status === 'scheduled' && <button type="button" className="ft-btn-primary" onClick={() => void act('start')}>Start</button>}
              {current.status === 'running' && <button type="button" className="ft-btn-secondary" onClick={() => void act('pause')}>Pause</button>}
              {current.status === 'paused' && <button type="button" className="ft-btn-primary" onClick={() => void act('resume')}>Resume</button>}
              {['scheduled', 'running', 'paused'].includes(current.status) && <button type="button" className="ft-btn-secondary" onClick={() => void act('cancel')}>Cancel mission</button>}
              <button type="button" className="ft-btn-secondary" onClick={() => void act('recharge')}>Recharge drone</button>
            </div>
            {!current.plan.feasible && <p className="text-xs text-amber mt-2">This flight needs more battery than is safely available.</p>}
            {current.report && <div className="mt-3 text-sm space-y-1"><Tag tone="warn">Simulated overlay</Tag>{current.report.findings.map((f: string) => <p key={f}>{f}</p>)}</div>}
          </Panel>
          <Panel title="Mission history">
            <Table head={['Date', 'Drone', 'Plot', 'Type', 'Status']} rows={missions.map((m) => [
              <button type="button" className="underline" onClick={() => setSelected(m._id)}>{formatDateShort(m.scheduledAt)}</button>, droneName(m.droneId), plotName(m.plotId), titleCase(m.kind), titleCase(m.status)])} />
          </Panel>
        </div>
      )}
    </div>
  );
}
export const DronesPage = () => <FarmGate>{(id) => <Drones farmId={id} />}</FarmGate>;

/* ───────────── Soil laboratory ───────────── */
const SOIL_FIELDS = [
  ['ph', 'pH'], ['nitrogen', 'Nitrogen (kg/ha)'], ['phosphorus', 'Phosphorus (kg/ha)'], ['potassium', 'Potassium (kg/ha)'], ['organicMatter', 'Organic matter %'], ['ec', 'Conductivity (dS/m)'],
  ['moistureRetention', 'Moisture retention %'], ['salinity', 'Salinity (g/kg)'], ['temperatureC', 'Soil temperature °C'],
] as const;

function Soil({ farmId }: { farmId: string }) {
  const run = useAction();
  const plots = usePlotOptions(farmId);
  const { data: samples = [] } = useRecords<Row[]>('/soil-samples', farmId);
  const [selected, setSelected] = useState('');
  const [other, setOther] = useState('');
  const current = samples.find((s) => s._id === selected) ?? samples[0];
  const compare = samples.find((s) => s._id === other);
  const plotName = (id: string) => plots.find((p) => p.value === id)?.label ?? 'Plot';
  const label = (s: Row) => `${plotName(s.plotId)} · ${formatDateShort(s.sampledAt)} · ${titleCase(s.source)}`;
  const history = samples.filter((s) => current && s.plotId === current.plotId && (s.source === 'virtual') === (current.source === 'virtual')).reverse().map((s) => ({ date: formatDateShort(s.sampledAt), ph: s.ph, health: s.analysis.healthScore }));

  const upload = (file?: File) => {
    if (!file) return;
    const body = new FormData();
    body.append('receipt', file);
    void run(() => api.post(`/soil-samples/${current._id}/report`, body), 'Report attached.');
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Soil Health Laboratory" description="Lab reports and manual entries are kept separate from simulated samples." />
      <Panel title="New soil sample" subtitle="A virtual sample copies the digital twin's simulated values and ignores typed ones.">
        <RecordForm submitLabel="Save sample" onSubmit={(v) => run(async () => { const res = await api.post('/soil-samples', { farmId, ...v }); setSelected(res.data.data._id); }, 'Sample saved.')}
          fields={[{ key: 'plotId', label: 'Plot', type: 'select', required: true, options: plots }, { key: 'source', label: 'Source', type: 'select', required: true, initial: 'manual', options: [{ value: 'manual', label: 'Manual entry' }, { value: 'lab_report', label: 'Laboratory result' }, { value: 'virtual', label: 'Virtual (simulated)' }] },
            { key: 'sampledAt', label: 'Sampled on', type: 'date', initial: today }, { key: 'labName', label: 'Laboratory' },
            { key: 'texture', label: 'Texture', type: 'select', options: ['sand', 'loamy_sand', 'sandy_loam', 'loam', 'silt_loam', 'clay_loam', 'clay'] },
            ...SOIL_FIELDS.map(([key, l]) => ({ key, label: l, type: 'number' as const }))]} />
      </Panel>
      {current && (
        <>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-xs">Sample<select className="ft-input block" value={current._id} onChange={(e) => setSelected(e.target.value)}>{samples.map((s) => <option key={s._id} value={s._id}>{label(s)}</option>)}</select></label>
            <label className="text-xs">Compare with<select className="ft-input block" value={other} onChange={(e) => setOther(e.target.value)}><option value="">—</option>{samples.filter((s) => s._id !== current._id).map((s) => <option key={s._id} value={s._id}>{label(s)}</option>)}</select></label>
            {current.source !== 'virtual' && <label className="text-xs">Attach lab report (image or PDF)<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="block text-xs" onChange={(e) => upload(e.target.files?.[0])} /></label>}
            {current.hasReport && <button type="button" className="ft-btn-secondary" onClick={() => void run(() => downloadBlob(`/soil-samples/${current._id}/report`, 'soil-report'))}>Download report</button>}
            <button type="button" className="text-danger underline text-xs" onClick={() => confirm('Delete this sample?') && void run(() => api.delete(`/soil-samples/${current._id}`))}>Delete</button>
          </div>
          {current.source === 'virtual' && <InlineBanner tone="warning">Simulated sample. It is not a measurement of your field.</InlineBanner>}
          <div className="grid lg:grid-cols-2 gap-5">
            <Panel title={`Health report${current.analysis.healthScore === null ? '' : `: ${current.analysis.healthScore}/100`}`} subtitle="Score is the share of measured properties inside general reference ranges.">
              <Table head={['Property', 'Value', ...(compare ? ['Compared'] : []), 'Range', 'Rating']} rows={current.analysis.ratings.map((r: Row) => [
                titleCase(r.property), `${r.value} ${r.unit}`, ...(compare ? [compare[r.property] ?? '—'] : []), `${r.low}–${r.high}`, <Tag tone={r.rating === 'adequate' ? 'good' : 'warn'}>{r.rating}</Tag>])} />
              {current.analysis.deficiencies.length > 0 && <p className="text-sm text-amber mt-2">Possible deficiencies: {current.analysis.deficiencies.map(titleCase).join(', ')}. Confirm with a soil laboratory before fertilising.</p>}
            </Panel>
            <Panel title="Crop suitability by pH and salinity">
              <Table head={['Crop', 'Suitability']} rows={current.analysis.suitability.slice(0, 8).map((s: Row) => [s.cropName, `${s.score}/100`])} />
              {!current.analysis.suitability.length && <p className="text-sm text-muted">Enter pH to rank crops.</p>}
            </Panel>
          </div>
          {history.length > 1 && <Panel title="Soil over time (this plot)"><Chart data={history} x="date" series={[['health', 'Health score'], ['ph', 'pH']]} /></Panel>}
        </>
      )}
    </div>
  );
}
export const SoilPage = () => <FarmGate>{(id) => <Soil farmId={id} />}</FarmGate>;

/* ───────────── Carbon ───────────── */
function Carbon({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: s } = useRecords<Row>('/emissions/summary', farmId);
  return (
    <div className="space-y-5">
      <PageHeader title="Carbon and Sustainability" description="Record energy, fuel, transport and fertilizer use to estimate the farm's footprint." badge={<SimulatedBadge label="Estimated Indicators" />} />
      {s && (
        <>
          <InlineBanner tone="info">{s.disclaimer}</InlineBanner>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total footprint" value={s.totalKgCo2e} suffix=" kg CO₂e" tone="forest" />
            <StatCard label="Per kg of produce" value={s.kgCo2ePerKgProduce ?? 0} decimals={3} sublabel={s.kgCo2ePerKgProduce === null ? 'Record a harvest to calculate' : 'kg CO₂e per kg'} tone="amber" />
            <StatCard label="Renewable share" value={s.renewableSharePercent ?? 0} suffix="%" sublabel={s.renewableSharePercent === null ? 'Add meter readings in Solar' : 'From meter readings'} tone="forest" />
            <StatCard label="Water conservation score" value={s.waterConservationScore ?? 0} sublabel="Area-weighted irrigation efficiency" tone="water" />
          </div>
          {s.byCategory.length > 0 && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Panel title="By category"><Chart bar data={s.byCategory} x="label" series={[['kgCo2e', 'kg CO₂e']]} /></Panel>
              <Panel title="By season"><Chart bar data={s.bySeason} x="label" series={[['kgCo2e', 'kg CO₂e']]} /></Panel>
            </div>
          )}
          <Panel title="Improvement goals">
            <RecordForm submitLabel="Set goal" onSubmit={(v) => run(() => api.post('/carbon-goals', { farmId, ...v }), 'Goal saved.')}
              fields={[{ key: 'year', label: 'Year', type: 'number', required: true, initial: () => new Date().getFullYear() }, { key: 'targetKgCo2e', label: 'Target kg CO₂e', type: 'number', required: true }]} />
            <ul className="mt-3 text-sm space-y-1">{s.goals.map((g: Row) => <li key={g._id}>{g.year}: {formatNumber(g.usedKgCo2e)} of {formatNumber(g.targetKgCo2e)} kg <Tag tone={g.onTrack ? 'good' : 'bad'}>{g.onTrack ? 'Within target' : 'Over target'}</Tag> <button type="button" className="underline text-xs text-danger" onClick={() => void run(() => api.delete(`/carbon-goals/${g._id}`))}>Remove</button></li>)}</ul>
          </Panel>
          <p className="text-xs text-muted">Default factors (kg CO₂e per unit): {Object.entries(s.factors).map(([k, v]) => `${titleCase(k)} ${v}`).join(' · ')}. Override the factor on any entry.</p>
        </>
      )}
      <Records title="Activity records" endpoint="/emissions" farmId={farmId}
        fields={[{ key: 'date', label: 'Date', type: 'date', initial: today }, { key: 'source', label: 'Source', type: 'select', required: true, initial: 'diesel_liter', options: [{ value: 'electricity_kwh', label: 'Electricity (kWh)' }, { value: 'diesel_liter', label: 'Diesel (litres)' }, { value: 'fertilizer_kg', label: 'Fertilizer (kg)' }, { value: 'transport_tonne_km', label: 'Transport (tonne-km)' }] },
          { key: 'category', label: 'Category', type: 'select', options: ['electricity', 'diesel', 'machinery', 'transport', 'fertilizer'] }, { key: 'quantity', label: 'Quantity', type: 'number', required: true, min: 0 }, { key: 'factor', label: 'Factor (optional)', type: 'number' }, { key: 'notes', label: 'Notes' }]}
        columns={[{ label: 'Date', render: (r) => formatDateShort(r.date) }, { label: 'Category', render: (r) => titleCase(r.category) }, { label: 'Quantity', render: (r) => r.quantity }, { label: 'Factor', render: (r) => r.factor }, { label: 'kg CO₂e', render: (r) => r.kgCo2e }]} />
    </div>
  );
}
export const CarbonPage = () => <FarmGate>{(id) => <Carbon farmId={id} />}</FarmGate>;

/* ───────────── Greenhouse ───────────── */
function HouseView({ row }: { row: Row }) {
  const [hour, setHour] = useState(13);
  const h = row.result.hours[hour];
  return (
    <Panel title="Greenhouse view" subtitle={`${row.lengthM} × ${row.widthM} × ${row.heightM} m`}>
      <label className="text-xs flex items-center gap-3">Hour {String(hour).padStart(2, '0')}:00<input type="range" min={0} max={23} value={hour} onChange={(e) => setHour(Number(e.target.value))} className="flex-1 accent-forest" /></label>
      <svg viewBox="0 0 320 170" className="w-full max-w-xl mx-auto mt-2" role="img" aria-label={`Greenhouse at ${hour}:00, ${h.inside} degrees inside, fans ${h.fan ? 'on' : 'off'}, lights ${h.light ? 'on' : 'off'}`}>
        <path d="M20 160 V70 Q160 -10 300 70 V160 Z" fill={h.light ? '#C7F36B' : '#4C9ED9'} fillOpacity={h.light ? 0.25 : 0.12} stroke="currentColor" strokeWidth="2" />
        <path d="M70 160 V47 M160 160 V30 M250 160 V47" stroke="currentColor" strokeOpacity="0.3" />
        {Array.from({ length: 9 }, (_, i) => <g key={i} transform={`translate(${42 + i * 29},150)`}><rect x="-9" y="0" width="18" height="8" fill="#647067" /><circle cy="-8" r="9" fill="#738A52" /><circle cx="3" cy="-11" r="3" fill="#D9534F" /></g>)}
        {[60, 160, 260].map((x) => <circle key={x} cx={x} cy="62" r="6" fill={h.light ? '#E6A23C' : '#647067'} />)}
        {[35, 285].map((x) => <g key={x} transform={`translate(${x},95)`} className={h.fan ? 'animate-spin' : ''} style={{ transformOrigin: `${x}px 95px`, transformBox: 'view-box' }}><circle r="11" fill="none" stroke="currentColor" /><path d="M0 -10 L0 10 M-10 0 L10 0" stroke="currentColor" strokeWidth="3" /></g>)}
      </svg>
      <p className="text-center text-sm font-mono-num">Inside {h.inside}°C · outside {h.outside}°C · humidity {h.humidity}% · fans {h.fan ? 'on' : 'off'}</p>
    </Panel>
  );
}

function Greenhouses({ farmId }: { farmId: string }) {
  const n = (key: string, label: string, initial: number) => ({ key, label, type: 'number' as const, initial, required: true });
  return (
    <div className="space-y-5">
      <PageHeader title="Greenhouse Simulation" description="Model a protected structure through one day, with automated fans and lights." badge={<SimulatedBadge />} />
      <Scenarios endpoint="/greenhouses" farmId={farmId} formTitle="New greenhouse"
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'cropName', label: 'Crop', type: 'select', required: true, initial: 'Tomato', options: ['Tomato', 'Capsicum', 'Cucumber', 'Lettuce', 'Strawberry'] },
          n('lengthM', 'Length (m)', 30), n('widthM', 'Width (m)', 10), n('heightM', 'Height (m)', 4), n('targetTempC', 'Target °C', 24), n('ventilationPercent', 'Ventilation %', 40), n('fanOnAboveC', 'Fans on above °C', 30),
          n('lightStartHour', 'Lights start hour', 6), n('lightHours', 'Light hours', 6), n('irrigationLitersPerM2', 'Irrigation L/m²/day', 4), n('co2Ppm', 'CO₂ (ppm)', 420), n('outsideTempC', 'Outside °C', 30), n('outsideHumidity', 'Outside humidity %', 55), n('tariffInr', 'Tariff ₹/kWh', 8)]}>
        {(row) => (
          <>
            {row.result.alerts.map((a: string) => <InlineBanner key={a} tone="warning">{a}</InlineBanner>)}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard label="Crop cycle" value={row.result.cycleDays} suffix=" days" tone="forest" sublabel={`Growth factor ${row.result.growthFactor}`} />
              <StatCard label="Energy per day" value={row.result.energyKwhPerDay} decimals={1} suffix=" kWh" tone="amber" />
              <StatCard label="Water per day" value={row.result.waterLitersPerDay} suffix=" L" tone="water" />
              <StatCard label="Profit per cycle" value={row.result.greenhouse.profit} prefix="₹" tone="forest" sublabel={`Open field: ₹${formatNumber(row.result.openField.profit)}`} />
            </div>
            <HouseView row={row} />
            <Panel title="Climate over 24 hours"><Chart data={row.result.hours} x="hour" series={[['inside', 'Inside °C'], ['outside', 'Outside °C'], ['humidity', 'Humidity %']]} /></Panel>
            <p className="text-xs text-muted">Simplified single-zone model. Profit excludes the cost of building the structure.</p>
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const GreenhousePage = () => <FarmGate>{(id) => <Greenhouses farmId={id} />}</FarmGate>;

/* ───────────── Hydroponics ───────────── */
function Hydro({ farmId }: { farmId: string }) {
  const run = useAction();
  const step = (row: Row, days: number) => run(() => api.post(`/hydroponics/${row._id}/step`, { days }));
  const patch = (row: Row, body: object, message: string) => run(() => api.patch(`/hydroponics/${row._id}`, body), message);
  return (
    <div className="space-y-5">
      <PageHeader title="Hydroponics and Vertical Farming" description="Build a virtual rack system and manage water chemistry day by day." badge={<SimulatedBadge label="Simplified Model" />} />
      <Scenarios endpoint="/hydroponics" farmId={farmId} formTitle="New system" submit="Build system"
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'type', label: 'System', type: 'select', required: true, initial: 'nft', options: [{ value: 'nft', label: 'NFT' }, { value: 'dwc', label: 'Deep water culture' }, { value: 'drip', label: 'Drip hydroponics' }, { value: 'vertical', label: 'Vertical farming' }] },
          { key: 'cropName', label: 'Crop', type: 'select', required: true, initial: 'Lettuce', options: ['Lettuce', 'Spinach', 'Basil', 'Strawberry', 'Tomato'] },
          { key: 'racks', label: 'Racks', type: 'number', initial: 4, required: true }, { key: 'levels', label: 'Levels per rack', type: 'number', initial: 4, required: true }, { key: 'plantsPerLevel', label: 'Plants per level', type: 'number', initial: 24, required: true },
          { key: 'reservoirLiters', label: 'Reservoir (L)', type: 'number', initial: 400, required: true }, { key: 'lightHours', label: 'Light hours', type: 'number', initial: 16 }, { key: 'pumpMinutesPerHour', label: 'Pump min/hour', type: 'number', initial: 15 }]}>
        {(row) => (
          <>
            {row.metrics?.alerts.map((a: string) => <InlineBanner key={a} tone="warning">{a}</InlineBanner>)}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <StatCard label="Day" value={row.day} sublabel={`${row.growthPercent}% grown`} tone="forest" />
              <StatCard label="pH" value={row.ph} decimals={2} sublabel={`Target ${row.range.phMin}–${row.range.phMax}`} />
              <StatCard label="EC (dS/m)" value={row.ec} decimals={2} sublabel={`Target ${row.range.ecMin}–${row.range.ecMax}`} />
              <StatCard label="Reservoir" value={row.levelLiters} suffix=" L" sublabel={`of ${row.reservoirLiters} L`} tone="water" />
              <StatCard label="Dissolved O₂" value={row.metrics?.dissolvedOxygen ?? 0} decimals={1} suffix=" mg/L" />
            </div>
            <Panel title="Rack layout" subtitle={`${row.racks} racks × ${row.levels} levels · ${row.plants} plants`}>
              <div className="flex gap-3 overflow-x-auto pb-2" role="img" aria-label={`${row.plants} plants on ${row.racks} racks`}>
                {Array.from({ length: Math.min(row.racks, 12) }, (_, r) => (
                  <div key={r} className="min-w-[64px] space-y-2">
                    {Array.from({ length: row.levels }, (_, l) => <div key={l} className="h-6 border-b-4 border-water flex items-end justify-around">{[0, 1, 2, 3].map((p) => <span key={p} className="w-2 rounded-t-full bg-olive" style={{ height: `${4 + row.growthPercent * 0.18}px` }} />)}</div>)}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className="ft-btn-primary" onClick={() => void step(row, 1)}>Run 1 day</button>
                <button type="button" className="ft-btn-secondary" onClick={() => void step(row, 7)}>Run 7 days</button>
                <button type="button" className="ft-btn-secondary" onClick={() => void patch(row, { levelLiters: row.reservoirLiters }, 'Reservoir refilled.')}>Refill water</button>
                <button type="button" className="ft-btn-secondary" onClick={() => void patch(row, { ph: (row.range.phMin + row.range.phMax) / 2 }, 'pH corrected.')}>Correct pH</button>
                <button type="button" className="ft-btn-secondary" onClick={() => void patch(row, { ec: (row.range.ecMin + row.range.ecMax) / 2 }, 'Nutrients dosed.')}>Dose nutrients</button>
              </div>
              <p className="text-xs text-muted mt-2">Full harvest estimate: {row.harvest.expectedKg} kg (₹{formatNumber(row.harvest.expectedRevenueInr)}). {row.metrics && `Last day: ${row.metrics.waterUsedLiters} L used against about ${row.metrics.soilEquivalentLiters} L in soil, ${row.metrics.energyKwh} kWh (₹${row.metrics.energyCostInr}).`}</p>
            </Panel>
            {row.history.length > 1 && <Panel title="History"><Chart data={row.history} x="day" series={[['ph', 'pH'], ['ec', 'EC'], ['energyKwh', 'Energy kWh']]} /></Panel>}
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const HydroponicsPage = () => <FarmGate>{(id) => <Hydro farmId={id} />}</FarmGate>;
