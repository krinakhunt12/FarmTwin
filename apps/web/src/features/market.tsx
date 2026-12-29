import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { InlineBanner, PageHeader, Panel, StatCard } from '../components/UI';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { formatInr, formatNumber, titleCase } from '../utils/format';
import { FarmGate, RecordForm, Records, Tag, today, useAction, useRecords, type Row } from './Records';
import { Chart, Table } from './shared';

const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN') : '—');

function Market({ farmId }: { farmId: string }) {
  const run = useAction();
  const [commodity, setCommodity] = useState('');
  const [quantity, setQuantity] = useState(10);
  const [sell, setSell] = useState<number | ''>('');
  const { data } = useRecords<Row>('/market-prices/analysis', farmId, commodity ? { commodity } : {});
  const { data: bookmarks = [] } = useRecords<Row[]>('/market-bookmarks', farmId);
  const { data: status } = useQuery({ queryKey: ['market-status'], queryFn: async () => (await api.get('/market-prices/status')).data.data as Row });
  const a = data?.analysis;
  const rate = sell === '' ? a?.latest.modalPrice ?? 0 : sell;
  return (
    <div className="space-y-5">
      <PageHeader title="Market Intelligence" description="Prices in ₹ per quintal, with their source, market and date." />
      {status && !status.liveImportAvailable && <InlineBanner tone="info">Live import from data.gov.in is not configured. Enter prices you have seen; FarmTwin never generates market prices.</InlineBanner>}
      {status?.liveImportAvailable && <Panel title="Import from data.gov.in"><RecordForm fields={[{ key: 'commodity', label: 'Commodity', required: true }, { key: 'state', label: 'State', initial: 'Gujarat' }]} submitLabel="Import" onSubmit={(v) => run(() => api.post('/market-prices/import', { farmId, ...v }), 'Imported.')} /></Panel>}
      {data && data.commodities.length > 0 && (
        <label className="text-xs inline-block">Commodity<select className="ft-input block" value={data.commodity ?? ''} onChange={(e) => { setCommodity(e.target.value); setSell(''); }}>{data.commodities.map((c: string) => <option key={c}>{c}</option>)}</select></label>
      )}
      {a && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Minimum" value={a.min} prefix="₹" tone="amber" />
            <StatCard label="Average modal" value={a.averageModal} prefix="₹" tone="forest" />
            <StatCard label="Maximum" value={a.max} prefix="₹" tone="forest" />
            <StatCard label={`Latest (${day(a.latest.date)})`} value={a.latest.modalPrice} prefix="₹" tone="forest" sublabel={`${a.latest.market} · trend ${a.trend}${a.changePercent === null ? '' : ` (${a.changePercent}%)`}`} />
          </div>
          <Panel title="Price history"><Chart data={data!.series} x="date" series={[['min', 'Min'], ['modal', 'Modal'], ['max', 'Max']]} /></Panel>
          <div className="grid lg:grid-cols-2 gap-5">
            <Panel title="Markets compared">
              <Table head={['Market', 'Average', 'Latest', 'Entries', '']} rows={a.markets.map((m: Row) => {
                const mark = bookmarks.find((b) => b.market === m.market && b.commodity === data!.commodity);
                return [m.market, formatInr(m.average), formatInr(m.latest), m.count, <button type="button" className="text-xs underline" aria-pressed={Boolean(mark)} onClick={() => void run(() => (mark ? api.delete(`/market-bookmarks/${mark._id}`) : api.post('/market-bookmarks', { farmId, commodity: data!.commodity, market: m.market })))}>{mark ? '★ Saved' : '☆ Save'}</button>];
              })} />
            </Panel>
            <Panel title="Month by month"><Chart bar data={a.months} x="month" series={[['average', 'Average modal ₹']]} height={200} /></Panel>
          </div>
          <Panel title="Revenue scenario" subtitle="A calculation from your assumptions, not a promise of sale price.">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs">Quantity (quintals)<input type="number" min={0} className="ft-input block" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} /></label>
              <label className="text-xs">Price ₹/quintal<input type="number" min={0} className="ft-input block" value={rate} onChange={(e) => setSell(e.target.value === '' ? '' : Number(e.target.value))} /></label>
              <p className="text-sm">Revenue <strong>{formatInr(quantity * rate)}</strong> · 10% lower {formatInr(quantity * rate * 0.9)} · 10% higher {formatInr(quantity * rate * 1.1)}</p>
            </div>
          </Panel>
        </>
      )}
      <Records title="Price records" endpoint="/market-prices" farmId={farmId}
        fields={[{ key: 'commodity', label: 'Commodity', required: true }, { key: 'market', label: 'Market', required: true }, { key: 'district', label: 'District' }, { key: 'date', label: 'Date', type: 'date', initial: today() }, { key: 'minPrice', label: 'Min ₹/quintal', type: 'number', min: 0, required: true }, { key: 'modalPrice', label: 'Modal ₹/quintal', type: 'number', min: 0, required: true }, { key: 'maxPrice', label: 'Max ₹/quintal', type: 'number', min: 0, required: true }]}
        columns={[{ label: 'Commodity', render: (r) => r.commodity }, { label: 'Market', render: (r) => [r.market, r.district].filter(Boolean).join(', ') }, { label: 'Date', render: (r) => day(r.date) }, { label: 'Min / Modal / Max', render: (r) => `${formatNumber(r.minPrice)} / ${formatNumber(r.modalPrice)} / ${formatNumber(r.maxPrice)}` }, { label: 'Source', render: (r) => <><Tag>{r.source}</Tag><div className="text-[11px] text-muted">updated {day(r.fetchedAt)}</div></> }]} />
      <Records title="Selling price alerts" endpoint="/price-alerts" farmId={farmId} editable={false}
        fields={[{ key: 'commodity', label: 'Commodity', required: true }, { key: 'direction', label: 'Alert when', type: 'select', required: true, initial: 'above', options: ['above', 'below'] }, { key: 'targetPrice', label: 'Price ₹/quintal', type: 'number', min: 0, required: true }]}
        columns={[{ label: 'Commodity', render: (r) => r.commodity }, { label: 'Target', render: (r) => `${titleCase(r.direction)} ${formatInr(r.targetPrice)}` }, { label: 'Status', render: (r) => (r.triggeredAt ? <Tag tone="good">Triggered {day(r.triggeredAt)}</Tag> : <Tag>Watching</Tag>) }]} />
    </div>
  );
}
export const MarketPage = () => <FarmGate>{(id) => <Market farmId={id} />}</FarmGate>;

/* ───────────── Schemes ───────────── */
const CATEGORIES = ['financial_assistance', 'crop_insurance', 'irrigation_subsidy', 'solar_pump', 'equipment', 'soil_testing', 'training'];

export function SchemesPage() {
  const run = useAction();
  const admin = useAuthStore((s) => s.user?.role) === 'admin';
  const [filter, setFilter] = useState({ search: '', category: '', state: 'Gujarat' });
  const [onlySaved, setOnlySaved] = useState(false);
  const [editing, setEditing] = useState('');
  const { data = [] } = useQuery({ queryKey: ['records', '/schemes', filter], queryFn: async () => (await api.get('/schemes', { params: filter })).data.data as Row[] });
  const mark = (s: Row, bookmarked: boolean, checked: string[]) => void run(() => api.put(`/schemes/${s._id}/bookmark`, { bookmarked, checked }));
  return (
    <div className="space-y-5">
      <PageHeader title="Government Scheme Explorer" description="Links to official sources. Check eligibility and deadlines there before applying." />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">Search<input className="ft-input block" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} /></label>
        <label className="text-xs">Category<select className="ft-input block" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}><option value="">All</option>{CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</select></label>
        <label className="text-xs">State<select className="ft-input block" value={filter.state} onChange={(e) => setFilter({ ...filter, state: e.target.value })}><option value="">All</option><option>Gujarat</option><option value="All India">National only</option></select></label>
        <label className="flex items-center gap-2 text-xs pb-2"><input type="checkbox" className="accent-forest" checked={onlySaved} onChange={(e) => setOnlySaved(e.target.checked)} />Saved only</label>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {data.filter((s) => !onlySaved || s.bookmarked).map((s) => (
          <Panel key={s._id} title={s.name} subtitle={`${titleCase(s.category)} · ${s.state}`} actions={<button type="button" className="text-xs underline" aria-pressed={s.bookmarked} onClick={() => mark(s, !s.bookmarked, s.checked)}>{s.bookmarked ? '★ Saved' : '☆ Save'}</button>}>
            <p className="text-sm">{s.summary}</p>
            <p className="text-xs mt-2"><strong>Eligibility:</strong> {s.eligibility.length ? '' : 'Not recorded here. See the official site.'}</p>
            {s.eligibility.length > 0 && <ul className="list-disc pl-5 text-xs">{s.eligibility.map((e: string) => <li key={e}>{e}</li>)}</ul>}
            <p className="text-xs mt-1"><strong>Documents:</strong> {s.documents.length ? '' : 'Not recorded here.'}</p>
            {s.documents.map((d: string) => <label key={d} className="flex gap-2 text-xs"><input type="checkbox" className="accent-forest" checked={s.checked.includes(d)} onChange={(e) => mark(s, true, e.target.checked ? [...s.checked, d] : s.checked.filter((x: string) => x !== d))} />{d}</label>)}
            <p className="text-xs mt-1"><strong>Deadline:</strong> {s.deadline ? day(s.deadline) : 'Not recorded'}</p>
            <p className="text-xs mt-2 text-muted">{s.lastVerified ? `Last verified ${day(s.lastVerified)}` : 'Not verified'}{s.verificationNote ? ` — ${s.verificationNote}` : ''}</p>
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sm underline">Official website</a>
            {admin && <button type="button" className="text-xs underline ml-3" onClick={() => setEditing(editing === s._id ? '' : s._id)}>Update details</button>}
            {editing === s._id && (
              <div className="mt-3">
                <RecordForm row={{ ...s, eligibility: s.eligibility.join('\n'), documents: s.documents.join('\n') }} submitLabel="Save"
                  fields={[{ key: 'eligibility', label: 'Eligibility (one per line)', type: 'textarea' }, { key: 'documents', label: 'Documents (one per line)', type: 'textarea' }, { key: 'deadline', label: 'Deadline', type: 'date' }, { key: 'lastVerified', label: 'Verified on', type: 'date' }]}
                  onSubmit={async (v) => run(() => api.patch(`/schemes/${s._id}`, { ...v, eligibility: String(v.eligibility ?? '').split('\n').filter(Boolean), documents: String(v.documents ?? '').split('\n').filter(Boolean) }), 'Updated.')} />
              </div>
            )}
          </Panel>
        ))}
      </div>
    </div>
  );
}
