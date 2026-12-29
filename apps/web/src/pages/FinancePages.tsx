import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Leaf, Paperclip, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { api, downloadBlob } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import { EmptyState, InlineBanner, LoadingScreen, PageHeader, Panel, SimulatedBadge, StatCard } from '../components/UI';
import { formatDateShort, formatInr, titleCase } from '../utils/format';

const EXPENSE_CATEGORIES = [
  'seeds', 'fertilizers', 'pesticides', 'labour', 'electricity', 'irrigation',
  'machinery', 'transportation', 'land_rental', 'equipment_maintenance', 'other',
];

interface Expense {
  _id: string; date: string; category: string; description: string; amount: number; cropName?: string;
  isRecurring?: boolean; recurringInterval?: string; receiptPath?: string;
}

interface ProfitRow {
  cropName: string; suitabilityScore: number; estimatedProductionKg: number; seedCostInr: number; fertilizerCostInr: number;
  labourCostInr: number; totalEstimatedCostInr: number; waterRequirementLiters: number; growingDurationDays: number;
  expectedSellingPriceInr: number; estimatedProfitInr: number; roiPercent: number; soilSuitable: boolean;
}

const emptyExpense = () => ({
  category: 'fertilizers', amount: 1000, date: new Date().toISOString().slice(0, 10), description: '', cropName: '', recurringInterval: '',
});

export function ExpensesPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const [filter, setFilter] = useState({ category: '', from: '', to: '', search: '' });
  const [page, setPage] = useState(1);
  const [file, setFile] = useState<File | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(emptyExpense);

  const { data, isLoading } = useQuery({
    queryKey: ['expenses', selectedFarmId, filter, page],
    queryFn: async () => (await api.get('/expenses', { params: { farmId: selectedFarmId, page, ...filter } })).data.data,
    enabled: Boolean(selectedFarmId),
    placeholderData: (previous) => previous,
  });
  const { data: summary } = useQuery({
    queryKey: ['expense-summary', selectedFarmId],
    queryFn: async () => (await api.get(`/expenses/summary/${selectedFarmId}`)).data.data,
    enabled: Boolean(selectedFarmId),
  });

  const reload = () => ['expenses', 'expense-summary', 'budgets', 'dashboard-summary'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const reset = () => { setEditing(null); setForm(emptyExpense()); setFile(null); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFarmId) return;
    const fields = {
      category: form.category, amount: form.amount, date: form.date, description: form.description, cropName: form.cropName,
      isRecurring: Boolean(form.recurringInterval), ...(form.recurringInterval ? { recurringInterval: form.recurringInterval } : {}),
    };
    if (editing) await api.patch(`/expenses/${editing}`, fields);
    else {
      const body = new FormData();
      Object.entries({ farmId: selectedFarmId, ...fields }).forEach(([k, v]) => body.append(k, String(v)));
      if (file) body.append('receipt', file);
      await api.post('/expenses', body, { headers: { 'Content-Type': 'multipart/form-data' } });
    }
    reset();
    reload();
  };

  const setPrice = async (crop: string, price: number) => {
    const next: Record<string, number> = {};
    for (const p of summary.prices) if (p.isOverride) next[p.cropName] = p.pricePerKg;
    if (price > 0) next[crop] = price;
    else delete next[crop];
    await api.patch(`/farms/${selectedFarmId}`, { priceOverrides: next });
    reload();
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (isLoading) return <LoadingScreen />;

  const items: Expense[] = data?.items ?? [];
  const pages = data?.pagination?.totalPages ?? data?.pagination?.pages ?? 1;

  return (
    <div className="space-y-6">
      <PageHeader title="Farming Expense Management" description="Input costs, receipts, ROI, cost per acre and per kg, and break-even selling price in INR." />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Expenses" value={summary?.totalExpenses ?? 0} prefix="₹" tone="amber" />
        <StatCard label="Est. Revenue" value={summary?.estimatedRevenue ?? 0} prefix="₹" tone="forest" />
        <StatCard label="Est. Profit" value={summary?.estimatedProfit ?? 0} prefix="₹" tone={(summary?.estimatedProfit ?? 0) >= 0 ? 'forest' : 'danger'} />
        <StatCard label="Est. ROI" value={summary?.roiPercent ?? 0} decimals={1} suffix="%" tone={(summary?.roiPercent ?? 0) >= 0 ? 'forest' : 'danger'} />
        <StatCard label="Cost per acre" value={summary?.costPerAcre ?? 0} prefix="₹" tone="amber" />
        <StatCard label="Cost per kg" value={summary?.costPerKg ?? 0} decimals={2} prefix="₹" tone="amber" />
        <StatCard label="Break-Even Price" value={summary?.breakEvenPricePerKg ?? 0} decimals={2} prefix="₹" suffix="/kg" tone="water" />
      </div>

      <Panel title="Selling prices used for revenue" subtitle="Illustrative defaults, not live market quotes. Type your own price to override; clear it to reset.">
        <div className="flex flex-wrap gap-3">
          {(summary?.prices ?? []).map((p: { cropName: string; pricePerKg: number; isOverride: boolean }) => (
            <label key={p.cropName} className="text-xs">{p.cropName} {p.isOverride && <span className="text-olive">(yours)</span>}
              <input key={p.pricePerKg} type="number" min="0" step="0.1" defaultValue={p.pricePerKg} className="ft-input block !w-32 font-mono-num"
                onBlur={(e) => Number(e.target.value) !== p.pricePerKg && void setPrice(p.cropName, Number(e.target.value))} />
            </label>
          ))}
        </div>
      </Panel>

      <form onSubmit={submit} className="ft-panel p-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <label className="text-xs">Category
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="ft-input block">
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
          </select>
        </label>
        <label className="text-xs">Amount (INR)
          <input type="number" min="1" step="any" required value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} className="ft-input block font-mono-num" />
        </label>
        <label className="text-xs">Date
          <input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="ft-input block" />
        </label>
        <label className="text-xs">Crop (optional)
          <select value={form.cropName} onChange={(e) => setForm({ ...form, cropName: e.target.value })} className="ft-input block">
            <option value="">Whole farm</option>
            {(summary?.prices ?? []).map((p: { cropName: string }) => <option key={p.cropName}>{p.cropName}</option>)}
          </select>
        </label>
        <label className="text-xs lg:col-span-2">Description
          <input required minLength={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="ft-input block" placeholder="e.g. Drip filter cleaning" />
        </label>
        <label className="text-xs">Repeats
          <select value={form.recurringInterval} onChange={(e) => setForm({ ...form, recurringInterval: e.target.value })} className="ft-input block">
            <option value="">Does not repeat</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="seasonal">Seasonal</option>
          </select>
        </label>
        <div className="flex gap-2">
          {!editing && (
            <label className="ft-btn-secondary !px-3 cursor-pointer shrink-0" title={file?.name ?? 'Attach receipt (PNG, JPG, WEBP, PDF)'}>
              <Upload className="w-4 h-4" />{file && <span className="max-w-[80px] truncate text-xs">{file.name}</span>}
              <input type="file" className="sr-only" accept=".png,.jpg,.jpeg,.webp,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          )}
          <button type="submit" className="ft-btn-primary flex-1"><Plus className="w-4 h-4" /> {editing ? 'Save' : 'Add'}</button>
          {editing && <button type="button" className="ft-btn-secondary" onClick={reset}>Cancel</button>}
        </div>
      </form>

      <div className="grid lg:grid-cols-12 gap-5">
        <Panel title="Expense Ledger" className="lg:col-span-8" subtitle={`Matching total ${formatInr(data?.totalAmount ?? 0)}`}>
          <div className="flex flex-wrap gap-2 mb-3">
            <select aria-label="Category filter" value={filter.category} onChange={(e) => { setPage(1); setFilter({ ...filter, category: e.target.value }); }} className="ft-input !w-auto !py-1.5 text-xs">
              <option value="">All Categories</option>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
            </select>
            <input type="date" aria-label="From date" value={filter.from} onChange={(e) => { setPage(1); setFilter({ ...filter, from: e.target.value }); }} className="ft-input !w-auto !py-1.5 text-xs" />
            <input type="date" aria-label="To date" value={filter.to} onChange={(e) => { setPage(1); setFilter({ ...filter, to: e.target.value }); }} className="ft-input !w-auto !py-1.5 text-xs" />
            <input aria-label="Search descriptions" placeholder="Search…" value={filter.search} onChange={(e) => { setPage(1); setFilter({ ...filter, search: e.target.value }); }} className="ft-input !w-40 !py-1.5 text-xs" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Category</th><th className="py-2 pr-3">Description</th><th className="py-2 pr-3 text-right">Amount</th><th />
              </tr></thead>
              <tbody className="divide-y divide-line dark:divide-darkline">
                {items.map((e) => (
                  <tr key={e._id}>
                    <td className="py-2.5 pr-3 text-xs font-mono-num">{formatDateShort(e.date)}</td>
                    <td className="py-2.5 pr-3">{titleCase(e.category)}{e.isRecurring && <span className="block text-[10px] text-olive">{e.recurringInterval}</span>}</td>
                    <td className="py-2.5 pr-3 text-muted">{e.description}</td>
                    <td className="py-2.5 pr-3 text-right font-mono-num font-semibold">{formatInr(e.amount)}</td>
                    <td className="py-2.5 whitespace-nowrap text-right">
                      {e.receiptPath && <button type="button" aria-label="Download receipt" className="p-1" onClick={() => void downloadBlob(`/expenses/${e._id}/receipt`, `receipt-${e._id}.${e.receiptPath!.split('.').pop()}`)}><Paperclip className="w-4 h-4" /></button>}
                      <button type="button" aria-label="Edit expense" className="p-1" onClick={() => { setEditing(e._id); setForm({ category: e.category, amount: e.amount, date: e.date.slice(0, 10), description: e.description, cropName: e.cropName ?? '', recurringInterval: e.isRecurring ? e.recurringInterval ?? 'monthly' : '' }); }}><Pencil className="w-4 h-4" /></button>
                      <button type="button" aria-label="Delete expense" className="p-1 text-danger" onClick={async () => { if (!confirm('Delete this expense?')) return; await api.delete(`/expenses/${e._id}`); reload(); }}><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {items.length === 0 && <p className="text-sm text-muted py-4">No expenses match.</p>}
          </div>
          {pages > 1 && (
            <div className="flex items-center gap-3 mt-3 text-xs">
              <button type="button" className="ft-btn-secondary !py-1 !text-xs" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
              Page {page} of {pages}
              <button type="button" className="ft-btn-secondary !py-1 !text-xs" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </Panel>
        <Panel title="By Category" className="lg:col-span-4">
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.byCategory ?? []} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="category" width={90} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: number) => formatInr(v)} />
                <Bar dataKey="amount" fill="#738A52" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function BudgetsPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const [form, setForm] = useState({
    name: 'Season budget', limitAmount: 125000, periodType: 'seasonal', season: 'rabi',
    startDate: iso(new Date(Date.now() - 30 * 86400000)), endDate: iso(new Date(Date.now() + 120 * 86400000)),
  });
  const { data: budgets = [], isLoading } = useQuery({
    queryKey: ['budgets', selectedFarmId],
    queryFn: async () => (await api.get(`/budgets?farmId=${selectedFarmId}`)).data.data as Array<{
      _id: string; name: string; periodType: string; startDate: string; endDate: string; limitAmount: number; spentAmount: number; utilizationPercent: number;
    }>,
    enabled: Boolean(selectedFarmId),
  });
  const reload = () => void qc.invalidateQueries({ queryKey: ['budgets', selectedFarmId] });

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader title="Budget Management" description="Monthly and seasonal spending ceilings with utilisation." />
      <form className="ft-panel p-5 flex flex-wrap gap-3 items-end" onSubmit={async (e) => {
        e.preventDefault();
        await api.post('/budgets', { ...form, farmId: selectedFarmId, endDate: `${form.endDate}T23:59:59.999Z` });
        reload();
      }}>
        <label className="text-xs flex-1 min-w-[180px]">Budget name<input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="ft-input block" /></label>
        <label className="text-xs">Period
          <select value={form.periodType} className="ft-input block" onChange={(e) => {
            const monthly = e.target.value === 'monthly';
            const now = new Date();
            setForm({ ...form, periodType: e.target.value, ...(monthly ? {
              startDate: iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1))), endDate: iso(new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0))),
            } : {}) });
          }}><option value="monthly">Monthly</option><option value="seasonal">Seasonal</option></select>
        </label>
        {form.periodType === 'seasonal' && (
          <label className="text-xs">Season<select value={form.season} onChange={(e) => setForm({ ...form, season: e.target.value })} className="ft-input block"><option value="kharif">Kharif</option><option value="rabi">Rabi</option><option value="zaid">Zaid</option><option value="annual">Annual</option></select></label>
        )}
        <label className="text-xs">Start<input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="ft-input block" /></label>
        <label className="text-xs">End<input type="date" required min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className="ft-input block" /></label>
        <label className="text-xs">Limit (INR)<input type="number" min="1" required value={form.limitAmount} onChange={(e) => setForm({ ...form, limitAmount: Number(e.target.value) })} className="ft-input block !w-36 font-mono-num" /></label>
        <button type="submit" className="ft-btn-primary"><Plus className="w-4 h-4" /> Create Budget</button>
      </form>

      {budgets.length === 0 && <EmptyState title="No data yet" description="Create a budget to track spending against it." />}
      <div className="grid md:grid-cols-2 gap-4">
        {budgets.map((b) => (
          <div key={b._id} className="ft-panel p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold">{b.name}</h3>
                <div className="text-xs text-muted">{titleCase(b.periodType)} · {formatDateShort(b.startDate)} – {formatDateShort(b.endDate)}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`font-mono-num text-sm font-semibold ${b.utilizationPercent > 100 ? 'text-danger' : 'text-forest dark:text-lime'}`}>{b.utilizationPercent}%</span>
                <button type="button" aria-label={`Delete ${b.name}`} className="text-danger p-1" onClick={async () => { if (!confirm(`Delete ${b.name}?`)) return; await api.delete(`/budgets/${b._id}`); reload(); }}><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="h-2.5 bg-sand-dark dark:bg-[#22342A] rounded-sm overflow-hidden">
              <div className={b.utilizationPercent > 100 ? 'h-full bg-danger' : b.utilizationPercent > 80 ? 'h-full bg-amber' : 'h-full bg-forest dark:bg-lime'} style={{ width: `${Math.min(100, b.utilizationPercent)}%` }} />
            </div>
            <div className="flex justify-between text-xs font-mono-num text-muted"><span>Spent: {formatInr(b.spentAmount)}</span><span>Limit: {formatInr(b.limitAmount)}</span></div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProfitabilityPage() {
  const [areaAcres, setAreaAcres] = useState(5);
  const [soilType, setSoilType] = useState('black_cotton');
  const [irrigationMethod, setIrrigationMethod] = useState('drip');
  const [priority, setPriority] = useState<'profit' | 'water_saving' | 'low_investment' | 'short_duration'>('profit');
  const [selectedCrops, setSelectedCrops] = useState<string[]>(['Cotton', 'Groundnut', 'Cumin', 'Wheat', 'Soybean']);

  const [prices, setPrices] = useState<Record<string, number>>({});
  const { data: crops = [] } = useQuery({
    queryKey: ['crops'],
    queryFn: async () => (await api.get('/crops')).data.data as Array<{ name: string; defaultPricePerKgInr: number }>,
  });
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['profitability', areaAcres, soilType, irrigationMethod, priority, selectedCrops, prices],
    queryFn: async () =>
      (
        await api.post('/yield-estimates/compare-crops', {
          areaAcres,
          soilType,
          irrigationMethod,
          cropNames: selectedCrops,
          priority,
          priceOverrides: prices,
        })
      ).data.data,
    enabled: selectedCrops.length >= 2 && areaAcres > 0,
  });

  const allOptions = crops.map((c) => c.name);

  const toggleCrop = (c: string) => {
    setSelectedCrops((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : prev.length < 8 ? [...prev, c] : prev));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Crop Profitability Comparison"
        description="Compare water footprint, input investment, duration, ROI, and suitability score before planting."
        badge={<SimulatedBadge label="Illustrative Prices" />}
      />

      <InlineBanner tone="info">
        Uses configurable illustrative default selling prices — never live market quotes.
      </InlineBanner>

      <div className="ft-panel p-5 space-y-4">
        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="ft-label">Cultivated Area (acres)</label>
            <input type="number" min="0.5" step="0.5" value={areaAcres} onChange={(e) => setAreaAcres(Number(e.target.value))} className="ft-input font-mono-num" />
          </div>
          <div>
            <label className="ft-label">Soil Type</label>
            <select value={soilType} onChange={(e) => setSoilType(e.target.value)} className="ft-input">
              <option value="black_cotton">Black Cotton</option>
              <option value="alluvial">Alluvial</option>
              <option value="sandy_loam">Sandy Loam</option>
              <option value="red_loam">Red Loam</option>
              <option value="clay_loam">Clay Loam</option>
              <option value="sandy">Sandy</option>
              <option value="saline">Saline</option>
            </select>
          </div>
          <div>
            <label className="ft-label">Irrigation</label>
            <select value={irrigationMethod} onChange={(e) => setIrrigationMethod(e.target.value)} className="ft-input">
              <option value="drip">Drip</option>
              <option value="sprinkler">Sprinkler</option>
              <option value="flood">Flood</option>
            </select>
          </div>
          <div>
            <label className="ft-label">Optimization Priority</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="ft-input">
              <option value="profit">Maximum Profit</option>
              <option value="water_saving">Minimum Water</option>
              <option value="low_investment">Low Investment</option>
              <option value="short_duration">Short Duration</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {allOptions.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => toggleCrop(c)}
              className={`px-2.5 py-1 text-xs rounded border ${
                selectedCrops.includes(c)
                  ? 'bg-forest text-white border-forest dark:bg-lime dark:text-forest'
                  : 'bg-sand dark:bg-darkbg text-muted border-line dark:border-darkline'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <Panel title="Selling prices (₹/kg)" subtitle="Enter your own or a sourced price. Blank fields use the illustrative default.">
        <div className="flex flex-wrap gap-3">
          {selectedCrops.map((name) => (
            <label key={name} className="text-xs">{name}
              <input type="number" min="0.1" step="0.1" className="ft-input block !w-28 font-mono-num"
                placeholder={String(crops.find((c) => c.name === name)?.defaultPricePerKgInr ?? '')}
                value={prices[name] ?? ''}
                onChange={(e) => setPrices((p) => {
                  const next = { ...p };
                  if (Number(e.target.value) > 0) next[name] = Number(e.target.value);
                  else delete next[name];
                  return next;
                })} />
            </label>
          ))}
        </div>
      </Panel>

      {isLoading ? (
        <LoadingScreen />
      ) : (
        <div className="ft-panel p-5 overflow-x-auto">
          <table className="w-full text-sm whitespace-nowrap">
            <thead>
              <tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">
                {['Crop', 'Suitability', 'Production', 'Seed', 'Fertilizer', 'Labour', 'Total cost', 'Water (kL)', 'Days', 'Price/kg', 'Profit', 'ROI'].map((h) => <th key={h} className="py-2 pr-3">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line dark:divide-darkline">
              {(rows as ProfitRow[]).map((r) => (
                <tr key={r.cropName}>
                  <td className="py-3 pr-3 font-semibold">{r.cropName}{!r.soilSuitable && <span className="block text-[10px] text-amber font-normal">soil not ideal</span>}</td>
                  <td className="py-3 pr-3 font-mono-num">{r.suitabilityScore}/100</td>
                  <td className="py-3 pr-3 font-mono-num">{r.estimatedProductionKg.toLocaleString('en-IN')} kg</td>
                  <td className="py-3 pr-3 font-mono-num">{formatInr(r.seedCostInr)}</td>
                  <td className="py-3 pr-3 font-mono-num">{formatInr(r.fertilizerCostInr)}</td>
                  <td className="py-3 pr-3 font-mono-num">{formatInr(r.labourCostInr)}</td>
                  <td className="py-3 pr-3 font-mono-num">{formatInr(r.totalEstimatedCostInr)}</td>
                  <td className="py-3 pr-3 font-mono-num text-water">{Math.round(r.waterRequirementLiters / 1000).toLocaleString('en-IN')}</td>
                  <td className="py-3 pr-3 font-mono-num">{r.growingDurationDays}</td>
                  <td className="py-3 pr-3 font-mono-num">₹{r.expectedSellingPriceInr}</td>
                  <td className={`py-3 pr-3 font-mono-num font-semibold ${r.estimatedProfitInr < 0 ? 'text-danger' : 'text-forest dark:text-lime'}`}>{formatInr(r.estimatedProfitInr)}</td>
                  <td className="py-3 font-mono-num">{r.roiPercent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SustainabilityPage() {
  const { selectedFarmId } = useUIStore();
  const { data, isLoading } = useQuery({
    queryKey: ['yield-estimates', selectedFarmId],
    queryFn: async () => (await api.get(`/yield-estimates?farmId=${selectedFarmId}`)).data.data,
    enabled: Boolean(selectedFarmId),
  });

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (isLoading) return <LoadingScreen />;
  const s = data?.sustainability;
  if (!s) return <EmptyState title="No data yet" description="Add plots and record irrigation to compute indicators." />;
  const n = (v: number) => (data.hasIrrigationData ? v : '—');

  return (
    <div className="space-y-6">
      <PageHeader title="Sustainability Dashboard" description="Water use, savings against a flood-irrigation baseline, fertilizer intensity and pumping energy." badge={<SimulatedBadge label="Estimated Indicators" />} />
      {!data.hasIrrigationData && <InlineBanner tone="info">No irrigation has been logged yet, so water-based indicators are not shown.</InlineBanner>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Sustainability Score" value={n(s.sustainabilityScore)} suffix="/100" tone="forest" icon={<Leaf className="w-4 h-4" />} />
        <StatCard label="Total water" value={n(s.totalWaterLiters)} suffix=" L" tone="water" />
        <StatCard label="Water per acre" value={n(s.waterPerAcreLiters)} suffix=" L" tone="water" />
        <StatCard label="Water / kg Yield" value={n(s.waterPerKgYieldLiters)} decimals={1} suffix=" L" tone="water" />
        <StatCard label="Water Savings" value={n(s.waterSavingsPercent)} decimals={1} suffix="%" tone="water" sublabel="vs flood baseline" />
        <StatCard label="Irrigation Efficiency" value={s.irrigationEfficiencyPercent} suffix="%" tone="forest" />
        <StatCard label="Fertilizer per acre" value={s.fertilizerKgPerAcre} decimals={1} suffix=" kg" tone="amber" />
        <StatCard label="Pumping energy" value={n(s.estimatedEnergyKwh)} decimals={1} suffix=" kWh" tone="amber" />
      </div>
      <Panel title="Historical water use" subtitle="Litres of logged irrigation per month">
        {data.waterHistory.length === 0 ? <p className="text-sm text-muted">No data yet.</p> : (
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.waterHistory}><CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="liters" name="Litres" fill="#4C9ED9" /></BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>
      <Panel title="Indicator Methodology">
        <div className="space-y-2 text-xs text-muted">
          {Object.entries(s.methodology as Record<string, string>).map(([k, v]) => (
            <div key={k} className="p-3 rounded border border-line dark:border-darkline bg-sand/40 dark:bg-darkbg"><strong className="text-ink dark:text-white font-mono">{k}:</strong> {v}</div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
