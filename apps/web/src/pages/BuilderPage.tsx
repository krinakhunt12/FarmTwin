import { Suspense, lazy, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Box, Grid, PenLine, Plus, Trash2 } from 'lucide-react';
import type { FarmAssetItem, FarmAssetType, PlotOverlayMode } from '@farmtwin/shared-types';
import { api } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import { toast } from '../stores/toastStore';
import { Farm2DBuilder, type BuilderPlot } from '../components/Farm2DBuilder';
import { EmptyState, ErrorState, LoadingScreen, PageHeader, Panel, SimulatedBadge, StatusBadge } from '../components/UI';
import { useTx } from '../locales/useTx';
import { useFarm } from '../hooks/useFarm';
import { cn, titleCase } from '../utils/format';

const Farm3DScene = lazy(() => import('../components/Farm3DScene').then((m) => ({ default: m.Farm3DScene })));

const ASSET_TYPES: FarmAssetType[] = ['sensor', 'water_tank', 'pipeline', 'pump', 'equipment'];
const EMPTY_PLOT = { name: '', cropName: 'Groundnut', area: 1, gridX: 0, gridY: 0, gridW: 2, gridH: 2 };

export function FarmBuilderPage() {
  const tx = useTx();
  const qc = useQueryClient();
  const { selectedFarmId, lowPerf2D } = useUIStore();
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [overlay, setOverlay] = useState<PlotOverlayMode>('crop');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY_PLOT | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Array<{ x: number; y: number }> | null>(null);

  const { data: farm, isLoading, error, refetch } = useFarm(selectedFarmId);
  const { data: crops = [] } = useQuery({
    queryKey: ['crops'],
    queryFn: async () => (await api.get('/crops')).data.data as Array<{ name: string; color: string }>,
  });
  const { data: sim } = useQuery({
    queryKey: ['sim-status', selectedFarmId],
    queryFn: async () => (await api.get(`/simulations/${selectedFarmId}/status`)).data.data as { simulatedHour?: number },
    enabled: Boolean(selectedFarmId) && view === '3d',
    refetchInterval: 5000,
  });

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (error) return <ErrorState message="The farm could not be loaded." onRetry={() => void refetch()} />;
  if (isLoading || !farm) return <LoadingScreen />;

  const plots = farm.plots as BuilderPlot[];
  const assets = farm.assets as FarmAssetItem[];
  const selected = plots.find((p) => p._id === selectedId) ?? null;
  const reload = () => qc.invalidateQueries({ queryKey: ['farm-detail', selectedFarmId] });
  // Errors are shown by the global toast; these handlers only need to stop on failure.
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await reload();
      return true;
    } catch {
      return false;
    }
  };
  const saveAssets = (next: FarmAssetItem[]) => run(() => api.patch(`/farms/${selectedFarmId}`, { assets: next }));

  const addAsset = (type: FarmAssetType) =>
    saveAssets([
      ...assets,
      { id: `${type}-${Date.now().toString(36)}`, type, label: `${titleCase(type)} ${assets.filter((a) => a.type === type).length + 1}`, x: 50, y: 50, status: 'online' },
    ]);

  const submitPlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const ok = await run(() =>
      editingId
        ? api.patch(`/farms/${selectedFarmId}/plots/${editingId}`, { ...form, areaUnit: 'acre' })
        : api.post(`/farms/${selectedFarmId}/plots`, { ...form, areaUnit: 'acre' })
    );
    if (ok) {
      toast('success', editingId ? 'Plot updated.' : 'Plot added.');
      setForm(null);
      setEditingId(null);
    }
  };

  const movePlot = (plot: BuilderPlot, gridX: number, gridY: number) => {
    const collides = plots.some(
      (o) => o._id !== plot._id && gridX < o.gridX + o.gridW && gridX + plot.gridW > o.gridX && gridY < o.gridY + o.gridH && gridY + plot.gridH > o.gridY
    );
    if (collides) return toast('info', 'Another plot already occupies that space.');
    void run(() => api.patch(`/farms/${selectedFarmId}/plots/${plot._id}`, { gridX, gridY }));
  };

  const numberField = (key: 'area' | 'gridX' | 'gridY' | 'gridW' | 'gridH', label: string, min: number, max: number, step = 1) => (
    <div>
      <label className="ft-label" htmlFor={key}>{label}</label>
      <input id={key} type="number" min={min} max={max} step={step} value={form![key]} onChange={(e) => setForm({ ...form!, [key]: Number(e.target.value) })} className="ft-input font-mono-num" />
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Digital Farm Builder"
        description={`${farm.name} · ${farm.areaInAcres} acres`}
        badge={<SimulatedBadge />}
        actions={
          <>
            <div className="flex border border-line dark:border-darkline rounded-md overflow-hidden">
              {(['2d', '3d'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className={cn('px-3 py-2 text-xs font-medium flex items-center gap-1.5', view === v ? 'bg-forest text-white' : 'bg-surface dark:bg-darksurface')}>
                  {v === '2d' ? <Grid className="w-3.5 h-3.5" /> : <Box className="w-3.5 h-3.5" />} {v.toUpperCase()}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => { setEditingId(null); setForm(form && !editingId ? null : EMPTY_PLOT); }} className="ft-btn-primary">
              <Plus className="w-4 h-4" /> {tx('Add Plot')}
            </button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {(['crop', 'moisture', 'health', 'irrigation'] as PlotOverlayMode[]).map((m) => (
          <button key={m} type="button" aria-pressed={overlay === m} onClick={() => setOverlay(m)} className={cn('px-3 py-1.5 text-xs font-medium rounded-md border capitalize', overlay === m ? 'bg-forest text-white border-forest dark:bg-lime dark:text-forest' : 'bg-surface dark:bg-darksurface border-line dark:border-darkline')}>
            {m}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-line dark:bg-darkline" />
        <select aria-label="Add farm component" value="" onChange={(e) => e.target.value && void addAsset(e.target.value as FarmAssetType)} className="ft-input !w-auto !py-1.5 text-xs">
          <option value="">+ Component…</option>
          {ASSET_TYPES.map((a) => <option key={a} value={a}>{titleCase(a)}</option>)}
        </select>
        {draft === null ? (
          <button type="button" onClick={() => { setView('2d'); setDraft([]); }} className="ft-btn-secondary !py-1.5 !text-xs">
            <PenLine className="w-3.5 h-3.5" /> Draw boundary
          </button>
        ) : (
          <>
            <span className="text-xs text-muted">Click the field to place corners ({draft.length}).</span>
            <button type="button" disabled={draft.length < 3} onClick={async () => (await run(() => api.patch(`/farms/${selectedFarmId}`, { boundary: draft }))) && setDraft(null)} className="ft-btn-accent !py-1.5 !text-xs">Save boundary</button>
            <button type="button" onClick={() => setDraft(null)} className="ft-btn-secondary !py-1.5 !text-xs">{tx('Cancel')}</button>
          </>
        )}
      </div>

      {form && (
        <form onSubmit={submitPlot} className="ft-panel p-5 grid sm:grid-cols-3 lg:grid-cols-8 gap-3 items-end">
          <div className="lg:col-span-2">
            <label className="ft-label" htmlFor="plot-name">Plot name</label>
            <input id="plot-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="ft-input" />
          </div>
          <div>
            <label className="ft-label" htmlFor="plot-crop">Crop</label>
            <select id="plot-crop" value={form.cropName} onChange={(e) => setForm({ ...form, cropName: e.target.value })} className="ft-input">
              {crops.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          </div>
          {numberField('area', 'Area (ac)', 0.1, 50000, 0.01)}
          {numberField('gridX', 'Column', 0, farm.gridCols - 1)}
          {numberField('gridY', 'Row', 0, farm.gridRows - 1)}
          {numberField('gridW', 'Width', 1, farm.gridCols)}
          {numberField('gridH', 'Height', 1, farm.gridRows)}
          <button type="submit" className="ft-btn-accent lg:col-start-8">{tx('Save')}</button>
        </form>
      )}

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-9 min-w-0">
          {view === '2d' ? (
            plots.length === 0 && draft === null ? (
              <EmptyState title="No data yet" description="Add your first plot to assign a crop and start simulating it." />
            ) : (
              <Farm2DBuilder
                gridCols={farm.gridCols} gridRows={farm.gridRows} plots={plots} assets={assets}
                boundary={draft ?? farm.boundary} drawing={draft !== null} overlay={overlay} selectedPlotId={selectedId}
                onSelectPlot={(p) => setSelectedId(p._id)} onMovePlot={movePlot}
                onMoveAsset={(id, x, y) => void saveAssets(assets.map((a) => (a.id === id ? { ...a, x, y } : a)))}
                onAddBoundaryPoint={(pt) => setDraft((d) => (d && d.length < 40 ? [...d, pt] : d))}
              />
            )
          ) : (
            <Suspense fallback={<LoadingScreen label="Loading 3D view..." />}>
              <Farm3DScene
                height={520}
                lowPerf={lowPerf2D}
                hour={sim?.simulatedHour}
                raining={(farm.latestReading?.rainfall ?? 0) > 0}
                selectedId={selectedId}
                onSelect={setSelectedId}
                plots={plots.map((p) => ({
                  id: p._id, name: p.name, cropName: p.cropName, growthPercent: p.growthPercent, soilMoisture: p.soilMoisture,
                  color: crops.find((c) => c.name === p.cropName)?.color ?? '#738A52', gridX: p.gridX, gridY: p.gridY, gridW: p.gridW, gridH: p.gridH,
                  irrigating: Boolean(p.lastIrrigatedAt && Date.now() - new Date(p.lastIrrigatedAt).getTime() < 3600000),
                }))}
                gridCols={farm.gridCols}
                gridRows={farm.gridRows}
              />
            </Suspense>
          )}
        </div>

        <div className="lg:col-span-3 space-y-4">
          <Panel title="Plot Inspector">
            {selected ? (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-lg font-bold">{selected.name}</div>
                  <div className="text-sm text-forest dark:text-lime font-medium">{selected.cropName}</div>
                </div>
                <StatusBadge status={selected.healthStatus} />
                <dl className="space-y-2 pt-2 border-t border-line dark:border-darkline">
                  {[
                    ['Area', `${selected.areaInAcres} ac`],
                    ['Growth stage', titleCase(selected.growthStage)],
                    ['Growth', `${selected.growthPercent.toFixed(1)}%`],
                    ['Soil moisture', `${selected.soilMoisture}%`],
                    ['Est. yield', `${selected.estimatedYieldKg.toLocaleString('en-IN')} kg`],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2"><dt className="text-muted">{k}</dt><dd className="font-mono-num">{v}</dd></div>
                  ))}
                </dl>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="ft-btn-secondary !py-1.5 !text-xs" onClick={() => {
                    setEditingId(selected._id);
                    setForm({ name: selected.name, cropName: selected.cropName, area: selected.areaInAcres, gridX: selected.gridX, gridY: selected.gridY, gridW: selected.gridW, gridH: selected.gridH });
                  }}>{tx('Edit')}</button>
                  <button type="button" className="ft-btn-secondary !py-1.5 !text-xs !text-danger" onClick={async () => {
                    if (!confirm(`Delete ${selected.name}?`)) return;
                    if (await run(() => api.delete(`/farms/${selectedFarmId}/plots/${selected._id}`))) setSelectedId(null);
                  }}>{tx('Delete')}</button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted">Select a plot to see its crop, growth, moisture, health and estimated yield.</p>
            )}
          </Panel>

          <Panel title="Components">
            {assets.length === 0 ? <p className="text-xs text-muted">No components placed.</p> : (
              <ul className="space-y-1.5 max-h-56 overflow-auto">
                {assets.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-xs">
                    <input aria-label={`Name of ${a.label}`} defaultValue={a.label} maxLength={60} className="ft-input !py-1 !text-xs"
                      onBlur={(e) => { const label = e.target.value.trim(); if (label && label !== a.label) void saveAssets(assets.map((x) => (x.id === a.id ? { ...x, label } : x))); }} />
                    <button type="button" aria-label={`Remove ${a.label}`} className="text-danger p-1" onClick={() => void saveAssets(assets.filter((x) => x.id !== a.id))}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {farm.boundary?.length > 0 && (
              <button type="button" className="text-xs underline text-muted mt-3" onClick={() => void run(() => api.patch(`/farms/${selectedFarmId}`, { boundary: [] }))}>Remove boundary</button>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
