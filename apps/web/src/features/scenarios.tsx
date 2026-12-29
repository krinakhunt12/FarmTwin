import { useState } from 'react';
import { PageHeader, Panel, SimulatedBadge, StatCard, InlineBanner } from '../components/UI';
import { api } from '../services/api';
import { cn, formatInr, formatNumber, titleCase } from '../utils/format';
import { FarmGate, RecordForm, Tag, useAction, useRecords, type Row } from './Records';
import { Chart, PlaybackBar, Scenarios, Table, usePlayback, usePlotOptions, usePlots } from './shared';

const badge = <SimulatedBadge label="Educational Simulation" />;
const Assumptions = ({ items }: { items: string[] }) => <ul className="list-disc pl-5 text-xs text-muted space-y-1">{items.map((a) => <li key={a}>{a}</li>)}</ul>;
const CROPS = ['Wheat', 'Rice', 'Cotton', 'Groundnut', 'Sugarcane', 'Maize', 'Bajra', 'Castor', 'Cumin', 'Onion', 'Tomato', 'Potato', 'Soybean', 'Chilli'];

/* ───────────── Disasters ───────────── */
const DISASTERS = ['drought', 'flooding', 'heatwave', 'frost', 'excessive_rainfall', 'water_shortage', 'strong_winds', 'cloudy_weather', 'soil_erosion', 'irrigation_failure'];

function DisasterResult({ row }: { row: Row }) {
  const r = row.result;
  const [plotId, setPlotId] = useState<string>(r.plots[0].plotId);
  const plot = r.plots.find((p: Row) => p.plotId === plotId) ?? r.plots[0];
  const play = usePlayback(r.days, 180);
  const now = plot.disaster.series[play.frame];
  const data = plot.disaster.series.slice(0, play.frame + 1).map((d: Row, i: number) => ({ day: d.day, event: d.moisture, baseline: plot.baseline.series[i].moisture }));
  return (
    <>
      <InlineBanner tone="warning">{titleCase(row.type)} at {row.intensity}% for {row.durationDays} days: {r.note} Illustrative model, not a forecast.</InlineBanner>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Yield change" value={r.disaster.yieldKg - r.baseline.yieldKg} suffix=" kg" tone="danger" />
        <StatCard label="Water change" value={Math.round((r.disaster.waterLiters - r.baseline.waterLiters) / 1000)} suffix=" kL" tone="water" />
        <StatCard label="Extra expense" value={r.disaster.expenses - r.baseline.expenses} prefix="₹" tone="amber" />
        <StatCard label="Profit change" value={r.disaster.profit - r.baseline.profit} prefix="₹" tone="danger" />
      </div>
      <Panel title="Animated timeline" actions={<select aria-label="Plot shown" value={plot.plotId} onChange={(e) => setPlotId(e.target.value)} className="ft-input !w-auto !py-1">{r.plots.map((p: Row) => <option key={p.plotId} value={p.plotId}>{p.plotName}</option>)}</select>}>
        <PlaybackBar play={play} length={r.days} label={`Day ${now.day}${now.active ? ' • event' : ''}`} />
        <div className="grid grid-cols-3 gap-3 my-3 text-center">
          {[['Moisture', `${now.moisture}%`], ['Growth', `${now.growth}%`], ['Stress', `${now.stress}%`]].map(([l, v]) => (
            <div key={l} className={cn('rounded-md border p-3', now.active ? 'border-amber' : 'border-line dark:border-darkline')}><div className="text-xs text-muted">{l}</div><div className="font-mono-num text-lg">{v}</div></div>
          ))}
        </div>
        <Chart data={data} x="day" series={[['event', 'With event: moisture %'], ['baseline', 'Baseline moisture %']]} />
      </Panel>
      <Panel title="Baseline and disaster, by plot">
        <Table head={['Plot', 'Yield (kg)', 'Water (kL)', 'Expense', 'Profit', 'Recovery']} rows={r.plots.map((p: Row) => [
          `${p.plotName} (${p.cropName})`, `${formatNumber(p.baseline.yieldKg)} → ${formatNumber(p.disaster.yieldKg)}`,
          `${formatNumber(p.baseline.waterLiters / 1000)} → ${formatNumber(p.disaster.waterLiters / 1000)}`,
          `${formatInr(p.baseline.expenses)} → ${formatInr(p.disaster.expenses)}`, `${formatInr(p.baseline.profit)} → ${formatInr(p.disaster.profit)}`,
          p.recoveryDays === null ? 'Not within 30 days' : `${p.recoveryDays} day(s)`,
        ])} />
      </Panel>
    </>
  );
}

function Disasters({ farmId }: { farmId: string }) {
  const plots = usePlotOptions(farmId);
  return (
    <div className="space-y-5">
      <PageHeader title="Disaster Simulation Center" description="Stress-test the farm. Your recorded farm data is not changed." badge={badge} />
      <Scenarios endpoint="/disasters" farmId={farmId} formTitle="New disaster scenario"
        fields={[
          { key: 'name', label: 'Scenario name', required: true }, { key: 'type', label: 'Disaster', type: 'select', required: true, initial: 'drought', options: DISASTERS },
          { key: 'intensity', label: 'Intensity %', type: 'number', min: 1, max: 100, initial: 60, required: true },
          { key: 'durationDays', label: 'Duration (days)', type: 'number', min: 1, max: 120, initial: 20, required: true },
          { key: 'startDate', label: 'Start date', type: 'date' }, { key: 'plotIds', label: 'Affected plots (empty = all)', type: 'multi', options: plots },
          { key: 'recoveryIrrigation', label: 'Recovery irrigation', type: 'checkbox', initial: true }, { key: 'recoveryDrainage', label: 'Recovery drainage', type: 'checkbox', initial: true },
        ]}>
        {(row) => <DisasterResult row={row} />}
      </Scenarios>
    </div>
  );
}
export const DisastersPage = () => <FarmGate>{(id) => <Disasters farmId={id} />}</FarmGate>;

/* ───────────── Crop rotation ───────────── */
const SEASONS = ['kharif', 'rabi', 'zaid'] as const;

function Rotation({ farmId }: { farmId: string }) {
  const run = useAction();
  const [slots, setSlots] = useState<Record<string, string>>({});
  const [held, setHeld] = useState('');
  const [hint, setHint] = useState<{ cell: string; items: Row[] } | null>(null);
  const [meta, setMeta] = useState({ name: '', areaAcres: 2 });
  const { data: plans = [] } = useRecords<Row[]>('/rotations', farmId);
  const [selected, setSelected] = useState('');
  const current = plans.find((p) => p._id === selected) ?? plans[0];
  const place = (cell: string, crop: string) => setSlots((s) => ({ ...s, [cell]: crop }));

  const suggest = async (year: number, season: string) => {
    const before = [...Array(year).keys()].flatMap((y) => SEASONS.map((s) => `${y + 1}-${s}`));
    const previous = before.slice(0, before.indexOf(`${year}-${season}`)).reverse().map((k) => slots[k]).find(Boolean) ?? '';
    await run(async () => {
      const res = await api.get('/rotations/recommend', { params: { farmId, season, previous } });
      setHint({ cell: `${year}-${season}`, items: res.data.data });
    });
  };

  const save = () => run(async () => {
    const res = await api.post('/rotations', {
      farmId, name: meta.name || 'Rotation plan', areaAcres: meta.areaAcres,
      slots: Object.entries(slots).filter(([, c]) => c).map(([k, cropName]) => ({ year: Number(k.split('-')[0]), season: k.split('-')[1], cropName })),
    });
    setSelected(res.data.data._id);
  }, 'Plan saved.');

  return (
    <div className="space-y-5">
      <PageHeader title="Crop Rotation Planner" description="Drag a crop onto a season, or pick a crop and click a season." badge={badge} />
      <Panel title="Three-year calendar">
        <div className="flex flex-wrap gap-1.5 mb-4" role="listbox" aria-label="Crops">
          {[...CROPS, 'Fallow'].map((c) => (
            <button key={c} type="button" draggable aria-pressed={held === c} onClick={() => setHeld(held === c ? '' : c)} onDragStart={() => setHeld(c)}
              className={cn('ft-badge cursor-grab', held === c ? 'border-forest bg-lime text-forest' : 'border-line dark:border-darkline')}>{c}</button>
          ))}
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          {[1, 2, 3].map((year) => (
            <div key={year}><h4 className="text-xs font-mono uppercase text-muted mb-1">Year {year}</h4>
              {SEASONS.map((season) => {
                const cell = `${year}-${season}`;
                return (
                  <div key={cell} onDragOver={(e) => e.preventDefault()} onDrop={() => held && place(cell, held)} className="rounded-md border border-dashed border-line dark:border-darkline p-2 mb-2">
                    <button type="button" aria-label={`Year ${year} ${season}`} className="w-full text-left" onClick={() => place(cell, held)}>
                      <div className="text-[11px] text-muted">{titleCase(season)}</div><div className="text-sm font-semibold">{slots[cell] || '—'}</div>
                    </button>
                    <button type="button" className="text-[11px] underline text-muted" onClick={() => void suggest(year, season)}>Suggest</button>
                    {hint?.cell === cell && hint.items.map((h) => <button key={h.cropName} type="button" className="block text-left text-[11px]" onClick={() => { place(cell, h.cropName); setHint(null); }}><strong>{h.cropName}</strong>: {h.reason}</button>)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3 mt-2">
          <label className="text-xs">Plan name<input className="ft-input block" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /></label>
          <label className="text-xs">Area (acres)<input type="number" min="0.05" step="any" className="ft-input block !w-28" value={meta.areaAcres} onChange={(e) => setMeta({ ...meta, areaAcres: Number(e.target.value) })} /></label>
          <button type="button" className="ft-btn-primary" disabled={!Object.values(slots).some(Boolean)} onClick={() => void save()}>Simulate and save</button>
        </div>
      </Panel>
      {plans.length > 0 && <div className="flex flex-wrap gap-2">{plans.map((p) => <button key={p._id} type="button" onClick={() => setSelected(p._id)} className={cn(current?._id === p._id ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')}>{p.name}</button>)}</div>}
      {current && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Rotation profit" value={current.result.totalProfit} prefix="₹" tone="forest" />
            <StatCard label="Monoculture profit" value={current.result.monoculture.totalProfit} prefix="₹" tone="amber" />
            <StatCard label="Soil N index, rotation" value={current.result.endNitrogen} tone="forest" />
            <StatCard label="Soil N index, monoculture" value={current.result.monoculture.endNitrogen} tone="amber" />
          </div>
          <Panel title="Season by season">
            <Table head={['Year', 'Season', 'Crop', 'Yield (kg)', 'Profit', 'N after', 'Notes']} rows={current.result.rows.map((r: Row) => [r.year, titleCase(r.season), r.cropName, formatNumber(r.yieldKg), formatInr(r.profit), r.nitrogenAfter, <span className="text-xs text-amber">{r.warnings.join('; ')}</span>])} />
          </Panel>
          <Panel title="Annual expense and profit"><Chart bar data={current.result.years} x="year" series={[['expense', 'Expense ₹'], ['profit', 'Profit ₹']]} /></Panel>
          <Panel title="Assumptions"><Assumptions items={current.result.assumptions} /></Panel>
        </>
      )}
    </div>
  );
}
export const RotationPage = () => <FarmGate>{(id) => <Rotation farmId={id} />}</FarmGate>;

/* ───────────── Intercropping ───────────── */
function Intercrop({ farmId }: { farmId: string }) {
  const plots = usePlotOptions(farmId);
  const companion = (n: number, crop: string) => [
    { key: `crop${n}`, label: `Crop ${n}`, type: 'select' as const, required: n < 3, initial: crop, options: CROPS },
    { key: `pct${n}`, label: `Share ${n} %`, type: 'number' as const, min: 1, max: 100, initial: n < 3 ? 50 : '' },
    { key: `row${n}`, label: `Row spacing ${n} (cm)`, type: 'number' as const, initial: 60 },
    { key: `gap${n}`, label: `Plant spacing ${n} (cm)`, type: 'number' as const, initial: 20 },
  ];
  const colors = ['bg-forest', 'bg-amber', 'bg-water', 'bg-olive'];
  return (
    <div className="space-y-5">
      <PageHeader title="Intercropping Lab" description="Allocate one area between companion crops. Shares cannot exceed 100%." badge={badge} />
      <Scenarios endpoint="/intercrops" farmId={farmId} formTitle="New intercropping plan"
        fields={[{ key: 'name', label: 'Plan name', required: true }, { key: 'plotId', label: 'Plot', type: 'select', options: plots }, { key: 'areaAcres', label: 'Area (acres)', type: 'number', required: true, initial: 1 },
          ...companion(1, 'Cotton'), ...companion(2, 'Groundnut'), ...companion(3, '')]}
        toBody={(v) => ({ name: v.name, plotId: v.plotId, areaAcres: v.areaAcres, parts: [1, 2, 3].filter((n) => v[`crop${n}`] && v[`pct${n}`]).map((n) => ({ cropName: v[`crop${n}`], percent: v[`pct${n}`], rowSpacingCm: v[`row${n}`], plantSpacingCm: v[`gap${n}`] })) })}>
        {(row) => (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard label="Combined yield" value={row.result.yieldKg} suffix=" kg" tone="forest" />
              <StatCard label="Profit" value={row.result.profit} prefix="₹" tone="forest" />
              <StatCard label="Land equivalent ratio" value={row.result.landEquivalentRatio} decimals={2} tone="amber" sublabel="Above 1 means better use than sole crops" />
              <StatCard label="Water" value={Math.round(row.result.waterLiters / 1000)} suffix=" kL" tone="water" />
            </div>
            <Panel title="Crop row layout" subtitle={`${row.result.unusedPercent}% of the area unused`}>
              <div className="flex h-32 gap-px rounded-md overflow-hidden border border-line" role="img" aria-label="Crop rows">
                {row.result.rows.flatMap((part: Row, i: number) => Array.from({ length: Math.max(1, Math.round(part.percent / 4)) }, (_, k) => (
                  <div key={`${i}-${k}`} className={cn('flex-1', colors[i])} title={part.cropName} />
                )))}
              </div>
              <div className="flex gap-4 mt-2 text-xs">{row.result.rows.map((p: Row, i: number) => <span key={p.cropName} className="flex items-center gap-1.5"><span className={cn('w-3 h-3 rounded-sm', colors[i])} />{p.cropName} {p.percent}%</span>)}</div>
            </Panel>
            <Panel title="Competition and profitability">
              <Table head={['Crop', 'Area', 'Yield (kg)', 'Shade', 'Competition', 'Benefit', 'Revenue − expense']} rows={row.result.rows.map((p: Row) => [p.cropName, `${p.areaAcres} ac`, formatNumber(p.yieldKg), `−${p.shadePenaltyPercent}%`, `−${p.competitionPenaltyPercent}%`, `+${p.benefitPercent}%`, formatInr(p.revenue - p.expense)])} />
              <p className="text-xs text-muted mt-3">Whole area under one crop: {row.result.sole.map((s: Row) => `${s.cropName} ${formatInr(s.profit)}`).join(' · ')}</p>
            </Panel>
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const IntercropPage = () => <FarmGate>{(id) => <Intercrop farmId={id} />}</FarmGate>;

/* ───────────── Pest spread ───────────── */
function PestResult({ row }: { row: Row }) {
  const r = row.result;
  const play = usePlayback(r.frames.length, 250);
  const frame = r.frames[play.frame];
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Yield loss" value={r.yieldLossKg} suffix=" kg" tone="danger" />
        <StatCard label="Crop loss value" value={r.lossInr} prefix="₹" tone="danger" />
        <StatCard label="Management cost" value={r.controlCost} prefix="₹" tone="amber" />
        <StatCard label="Area affected at end" value={r.frames[r.frames.length - 1].affectedPercent} suffix="%" tone="amber" />
      </div>
      <div className="grid lg:grid-cols-2 gap-5">
        <Panel title="Spread heatmap" subtitle="Darker red means a higher simulated pest level">
          <PlaybackBar play={play} length={r.frames.length} label={`Day ${frame.day}`} />
          <div className="grid gap-px mt-3 bg-line dark:bg-darkline" style={{ gridTemplateColumns: `repeat(${r.width}, 1fr)` }} role="img" aria-label={`Day ${frame.day}: ${frame.affectedPercent}% of planted area affected`}>
            {frame.cells.map((v: number, i: number) => <div key={i} className="aspect-square bg-surface dark:bg-darksurface"><div className="w-full h-full bg-danger" style={{ opacity: v / 100 }} /></div>)}
          </div>
        </Panel>
        <Panel title="Management strategies compared">
          <Table head={['Strategy', 'Loss (kg)', 'Loss + cost']} rows={r.comparison.map((c: Row) => [<span>{c.label} {c.strategy === row.strategy && <Tag tone="good">Shown</Tag>}</span>, formatNumber(c.yieldLossKg), formatInr(c.netImpactInr)])} />
          <Chart data={r.frames} x="day" series={[['affectedPercent', 'Area affected %']]} height={180} />
        </Panel>
      </div>
      <p className="text-xs text-muted">Rules: spread grows with temperature and humidity fit, density, host crop and infected neighbouring cells. This is not a validated pest forecast and names no products or doses.</p>
    </>
  );
}

function Pests({ farmId }: { farmId: string }) {
  const plots = usePlotOptions(farmId);
  return (
    <div className="space-y-5">
      <PageHeader title="Pest Outbreak Spread" description="Watch an outbreak move across your layout and compare responses." badge={badge} />
      <Scenarios endpoint="/pest-simulations" farmId={farmId} formTitle="New outbreak"
        fields={[
          { key: 'name', label: 'Scenario name', required: true },
          { key: 'pest', label: 'Pest category', type: 'select', required: true, initial: 'sucking_insects', options: ['sucking_insects', 'caterpillars', 'fungal_disease', 'bacterial_blight'] },
          { key: 'originPlotId', label: 'Starts in', type: 'select', required: true, options: plots },
          { key: 'strategy', label: 'Strategy to show', type: 'select', required: true, initial: 'none', options: [{ value: 'none', label: 'No action' }, { value: 'scouting', label: 'Scouting and removal' }, { value: 'biological', label: 'Biological control' }, { value: 'targeted', label: 'Targeted treatment' }] },
          { key: 'temperatureC', label: 'Temperature °C', type: 'number', initial: 28, required: true }, { key: 'humidity', label: 'Humidity %', type: 'number', initial: 65, required: true },
          { key: 'density', label: 'Plant density %', type: 'number', initial: 60 }, { key: 'days', label: 'Days', type: 'number', initial: 30, min: 1, max: 60 },
        ]}>
        {(row) => <PestResult row={row} />}
      </Scenarios>
    </div>
  );
}
export const PestPage = () => <FarmGate>{(id) => <Pests farmId={id} />}</FarmGate>;

/* ───────────── Solar ───────────── */
function Solar({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: readings = [] } = useRecords<Row[]>('/energy-readings', farmId);
  const n = (key: string, label: string, initial: number) => ({ key, label, type: 'number' as const, initial, required: true, min: 0 });
  return (
    <div className="space-y-5">
      <PageHeader title="Solar and Pump Energy" description="Size panels and a pump schedule, and compare with grid-only cost." badge={badge} />
      <Scenarios endpoint="/energy-systems" farmId={farmId} formTitle="New energy scenario"
        fields={[{ key: 'name', label: 'Scenario name', required: true }, n('panelKw', 'Panel size (kW)', 5), n('peakSunHours', 'Peak sun hours', 5.5), n('cloudCoverPercent', 'Cloud cover %', 10),
          n('pumpKw', 'Pump (kW)', 3.7), n('pumpStartHour', 'Pump start hour', 9), n('pumpHours', 'Pump hours/day', 6), n('batteryKwh', 'Battery (kWh)', 0),
          n('gridTariffInr', 'Grid tariff ₹/kWh', 8), n('installCostPerKwInr', 'Panel cost ₹/kW', 50000), n('batteryCostPerKwhInr', 'Battery cost ₹/kWh', 20000), n('subsidyPercent', 'Subsidy %', 0)]}>
        {(row) => (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard label="Generation per day" value={row.result.dailyGenerationKwh} decimals={1} suffix=" kWh" tone="amber" />
              <StatCard label="Renewable share" value={row.result.renewableSharePercent} suffix="%" tone="forest" />
              <StatCard label="Annual saving" value={row.result.annualSavingInr} prefix="₹" tone="forest" sublabel={`Grid-only ${formatInr(row.result.annualGridOnlyCostInr)}`} />
              <StatCard label="Simple payback" value={row.result.paybackYears ?? 0} decimals={1} suffix=" yrs" tone="water" sublabel={row.result.paybackYears === null ? 'No saving: never pays back' : `Investment ${formatInr(row.result.capitalCostInr)}`} />
            </div>
            <Panel title="Hourly balance"><Chart data={row.result.hours} x="hour" series={[['solar', 'Solar kW'], ['load', 'Pump kW'], ['grid', 'Grid kW'], ['battery', 'Battery kWh']]} /></Panel>
            <Panel title="Assumptions"><Assumptions items={row.result.assumptions} /></Panel>
          </>
        )}
      </Scenarios>
      <Panel title="Recorded meter readings" subtitle="Real readings you enter; used for the carbon module's renewable share.">
        <RecordForm submitLabel="Add reading" onSubmit={(v) => run(() => api.post('/energy-readings', { farmId, ...v }), 'Added.')}
          fields={[{ key: 'date', label: 'Date', type: 'date', required: true }, { key: 'consumedKwh', label: 'Consumed kWh', type: 'number', required: true }, { key: 'generatedKwh', label: 'Generated kWh', type: 'number' }, { key: 'gridKwh', label: 'From grid kWh', type: 'number' }]} />
        <Table head={['Date', 'Consumed', 'Generated', 'Grid']} rows={readings.map((r) => [r.date.slice(0, 10), r.consumedKwh, r.generatedKwh, r.gridKwh])} />
      </Panel>
    </div>
  );
}
export const SolarPage = () => <FarmGate>{(id) => <Solar farmId={id} />}</FarmGate>;

/* ───────────── Insurance ───────────── */
function Insurance({ farmId }: { farmId: string }) {
  const { data: disasters = [] } = useRecords<Row[]>('/disasters', farmId);
  return (
    <div className="space-y-5">
      <PageHeader title="Crop Insurance Simulator" description="Explore how premium, coverage and deductible change a hypothetical payout." badge={<SimulatedBadge label="Hypothetical" />} />
      <Scenarios endpoint="/insurance" farmId={farmId} formTitle="New policy scenario" submit="Calculate"
        fields={[
          { key: 'name', label: 'Scenario name', required: true }, { key: 'cropValueInr', label: 'Crop value ₹', type: 'number', required: true, initial: 200000 },
          { key: 'premiumInr', label: 'Premium ₹', type: 'number', required: true, initial: 4000 }, { key: 'coveragePercent', label: 'Coverage %', type: 'number', required: true, initial: 80 },
          { key: 'deductiblePercent', label: 'Deductible %', type: 'number', required: true, initial: 5 },
          { key: 'disasterId', label: 'Apply a disaster scenario', type: 'select', options: disasters.map((d) => ({ value: d._id, label: d.name })) },
        ]}>
        {(row) => (
          <>
            <InlineBanner tone="warning">{row.result.disclaimer}</InlineBanner>
            {row.result.disaster && <InlineBanner tone="info">{row.result.disaster.name}: {row.result.disaster.lossPercent}% loss, payout {formatInr(row.result.disaster.payoutInr)}, uncovered {formatInr(row.result.disaster.uncoveredInr)}.</InlineBanner>}
            <Panel title="Loss scenarios">
              <Table head={['Crop loss', 'Loss', 'Payout', 'Uncovered', 'Cost to you incl. premium', 'Without insurance']} rows={row.result.scenarios.map((s: Row) => [`${s.lossPercent}%`, formatInr(s.lossInr), formatInr(s.payoutInr), formatInr(s.uncoveredInr), formatInr(s.netWithInsuranceInr), formatInr(s.netWithoutInsuranceInr)])} />
              <Chart data={row.result.scenarios} x="lossPercent" series={[['netWithInsuranceInr', 'With insurance ₹'], ['netWithoutInsuranceInr', 'Without insurance ₹']]} />
            </Panel>
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const InsurancePage = () => <FarmGate>{(id) => <Insurance farmId={id} />}</FarmGate>;

/* ───────────── Optimisation ───────────── */
function Optimise({ farmId }: { farmId: string }) {
  const acres = usePlots(farmId).reduce((s, p) => s + p.areaInAcres, 0);
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Strategy Optimiser" description="Grid search over crop mixes. Returns several feasible choices with their trade-offs, not a single best answer." badge={badge} />
      <Scenarios endpoint="/optimizations" farmId={farmId} formTitle="Goals and constraints" submit="Search strategies"
        fields={[
          { key: 'name', label: 'Run name', required: true },
          { key: 'objective', label: 'Objective', type: 'select', required: true, initial: 'balanced', options: [{ value: 'profit', label: 'Maximize profit' }, { value: 'yield', label: 'Maximize yield' }, { value: 'water', label: 'Minimize water' }, { value: 'expense', label: 'Minimize expense' }, { value: 'environment', label: 'Minimize environmental impact' }, { value: 'balanced', label: 'Balance objectives' }] },
          { key: 'season', label: 'Season', type: 'select', required: true, initial: 'kharif', options: ['kharif', 'rabi', 'zaid', 'annual'] },
          { key: 'irrigationMethod', label: 'Irrigation', type: 'select', required: true, initial: 'drip', options: ['drip', 'sprinkler', 'flood', 'manual'] },
          { key: 'landAcres', label: 'Land (acres)', type: 'number', required: true, initial: Number(acres.toFixed(2)) || 5 },
          { key: 'waterLiters', label: 'Water available (L)', type: 'number', required: true, initial: 20000000 },
          { key: 'budgetInr', label: 'Budget ₹', type: 'number', required: true, initial: 200000 }, { key: 'labourPersonDays', label: 'Labour (person-days)', type: 'number', required: true, initial: 500 },
          { key: 'crops', label: 'Limit to crops (optional)', type: 'multi', options: CROPS },
        ]}>
        {(row) => row.result.strategies.length === 0 ? <InlineBanner tone="warning">No crop mix fits these constraints. Raise the budget, water or labour.</InlineBanner> : (
          <>
            <p className="text-xs text-muted">{formatNumber(row.result.evaluated)} mixes searched, {formatNumber(row.result.feasible)} within your constraints.</p>
            <Panel title="Alternative strategies">
              <Table head={['#', 'Crop mix', 'Profit', 'Yield (kg)', 'Water (kL)', 'Expense', 'Person-days', 'kg CO₂e']} rows={row.result.strategies.map((s: Row, i: number) => [
                i + 1, s.allocation.map((a: Row) => `${a.cropName} ${a.acres} ac`).join(' + '), formatInr(s.profit), formatNumber(s.yieldKg), formatNumber(s.waterLiters / 1000), formatInr(s.expenseInr), s.labourDays, formatNumber(s.co2Kg)])} />
            </Panel>
            <div className="grid lg:grid-cols-2 gap-5">
              <Panel title="Money trade-off"><Chart bar data={row.result.strategies.map((s: Row, i: number) => ({ ...s, label: `#${i + 1}` }))} x="label" series={[['profit', 'Profit ₹'], ['expenseInr', 'Expense ₹']]} /></Panel>
              <Panel title="Water trade-off"><Chart bar data={row.result.strategies.map((s: Row, i: number) => ({ label: `#${i + 1}`, kl: Math.round(s.waterLiters / 1000) }))} x="label" series={[['kl', 'Water kL']]} /></Panel>
            </div>
            <Panel title="Assumptions"><Assumptions items={row.result.assumptions} /></Panel>
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const OptimisePage = () => <FarmGate>{(id) => <Optimise farmId={id} />}</FarmGate>;

/* ───────────── Tournament ───────────── */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

function Tournaments({ farmId }: { farmId: string }) {
  const contender = (n: number, method: string, threshold: number) => [
    { key: `crop${n}`, label: `Crop ${n}`, type: 'select' as const, required: n < 3, initial: n < 3 ? 'Cotton' : '', options: CROPS },
    { key: `method${n}`, label: `Irrigation ${n}`, type: 'select' as const, required: true, initial: method, options: ['drip', 'sprinkler', 'flood', 'manual'] },
    { key: `threshold${n}`, label: `Water below moisture % ${n}`, type: 'number' as const, initial: threshold, required: true },
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Simulation Tournament" description="Strategies compete on the same starting farm and identical weather. The same seed always gives the same result." badge={badge} />
      <Scenarios endpoint="/tournaments" farmId={farmId} formTitle="New tournament" submit="Start tournament" refetchWhile={(r) => r.status === 'queued'}
        fields={[
          { key: 'name', label: 'Tournament name', required: true },
          { key: 'objective', label: 'Score by', type: 'select', required: true, initial: 'balanced', options: ['profit', 'yield', 'water', 'expense', 'environment', 'balanced'] },
          { key: 'days', label: 'Days', type: 'number', initial: 120, required: true }, { key: 'areaAcres', label: 'Area (acres)', type: 'number', initial: 2, required: true },
          { key: 'seed', label: 'Weather seed', initial: 'season-1', required: true },
          ...contender(1, 'drip', 50), ...contender(2, 'flood', 50), ...contender(3, 'sprinkler', 45),
        ]}
        toBody={(v) => ({ name: v.name, objective: v.objective, days: v.days, areaAcres: v.areaAcres, seed: v.seed, contenders: [1, 2, 3].filter((n) => v[`crop${n}`]).map((n) => ({ name: `${titleCase(v[`method${n}`])} ${v[`crop${n}`]} (${n})`, cropName: v[`crop${n}`], irrigationMethod: v[`method${n}`], irrigationThreshold: v[`threshold${n}`] })) })}>
        {(row) => row.status !== 'done' ? <InlineBanner tone={row.status === 'failed' ? 'danger' : 'info'}>{row.status === 'failed' ? row.error : 'Running in the background…'}</InlineBanner> : (
          <>
            <Panel title="Ranking" actions={<button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => download(`${row.name}.csv`, ['rank,name,score,yieldKg,waterLiters,expense,profit,sustainability', ...row.results.map((r: Row) => [r.rank, r.name, r.score, r.yieldKg, r.waterLiters, r.expense, r.profit, r.sustainability].join(','))].join('\n'))}>Export CSV</button>}>
              <Table head={['Rank', 'Strategy', 'Score', 'Yield (kg)', 'Water (kL)', 'Expense', 'Profit', 'Sustainability']} rows={row.results.map((r: Row) => [r.rank, <span>{r.name}<div className="text-[11px] text-muted">{r.explanation}</div></span>, r.score, formatNumber(r.yieldKg), formatNumber(r.waterLiters / 1000), formatInr(r.expense), formatInr(r.profit), r.sustainability])} />
            </Panel>
            <div className="grid lg:grid-cols-2 gap-5">
              <Panel title="Trade-offs"><Chart bar data={row.results} x="rank" series={[['profit', 'Profit ₹'], ['expense', 'Expense ₹']]} /></Panel>
              <Panel title="Soil moisture over time"><Chart data={row.results[0].series.map((d: Row, i: number) => Object.fromEntries([['day', d.day], ...row.results.map((r: Row) => [r.name, r.series[i].moisture])]))} x="day" series={row.results.map((r: Row) => [r.name, r.name])} /></Panel>
            </div>
          </>
        )}
      </Scenarios>
    </div>
  );
}
export const TournamentPage = () => <FarmGate>{(id) => <Tournaments farmId={id} />}</FarmGate>;
