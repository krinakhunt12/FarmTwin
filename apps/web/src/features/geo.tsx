import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { lineLengthM, ringAreaM2, type LngLat } from '@farmtwin/simulation-engine';
import { InlineBanner, PageHeader, Panel } from '../components/UI';
import { api } from '../services/api';
import { toast } from '../stores/toastStore';
import { formatNumber, titleCase } from '../utils/format';
import { FarmGate, useAction, useRecords, type Row } from './Records';
import { Table, usePlots } from './shared';

const SATELLITE = import.meta.env.VITE_SATELLITE_TILE_URL as string | undefined;
const STREET = import.meta.env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DRAW = ['boundary', 'plot', 'pipeline', 'reservoir', 'sensor', 'marker', 'measure'] as const;
type Tool = (typeof DRAW)[number] | '';
const COLOR: Record<string, string> = { boundary: '#183D2B', plot: '#738A52', pipeline: '#4C9ED9', reservoir: '#4C9ED9', sensor: '#E6A23C', marker: '#D9534F', measure: '#D9534F' };
const isArea = (t: Tool) => t === 'boundary' || t === 'plot';
const isLine = (t: Tool) => t === 'pipeline' || t === 'measure';
const acres = (m2: number) => `${formatNumber(Math.round((m2 / 4046.86) * 100) / 100)} acres`;

function healthColor(p?: Row) {
  return !p ? COLOR.plot : p.healthStatus === 'optimal' ? '#738A52' : p.healthStatus === 'moderate' ? '#C7F36B' : p.healthStatus === 'stressed' ? '#E6A23C' : '#D9534F';
}

function FarmMap({ farmId }: { farmId: string }) {
  const run = useAction();
  const plots = usePlots(farmId);
  const { data: features = [] } = useRecords<Row[]>('/geo-features', farmId);
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const saved = useRef<L.LayerGroup>();
  const draft = useRef<L.LayerGroup>();
  const [tool, setTool] = useState<Tool>('');
  const [points, setPoints] = useState<LngLat[]>([]);
  const [name, setName] = useState('');
  const [plotId, setPlotId] = useState('');
  const [overlay, setOverlay] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Row[]>([]);
  const toolRef = useRef(tool);
  toolRef.current = tool;

  useEffect(() => {
    const m = L.map(holder.current!).setView([22.3, 70.8], 13);
    const layers: Record<string, L.TileLayer> = { Street: L.tileLayer(STREET, { attribution: '© OpenStreetMap contributors', maxZoom: 19 }).addTo(m) };
    if (SATELLITE) layers.Satellite = L.tileLayer(SATELLITE, { attribution: import.meta.env.VITE_SATELLITE_ATTRIBUTION || 'Imagery provider', maxZoom: 19 });
    L.control.layers(layers).addTo(m);
    L.control.scale().addTo(m);
    saved.current = L.layerGroup().addTo(m);
    draft.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (toolRef.current) setPoints((p) => [...p, [Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]]);
    });
    map.current = m;
    return () => { m.remove(); };
  }, []);

  const fitted = useRef(false);
  useEffect(() => {
    const group = saved.current!;
    group.clearLayers();
    const all: L.LatLngTuple[] = [];
    for (const f of features) {
      const g = f.geometry;
      const flip = (c: LngLat): L.LatLngTuple => [c[1], c[0]];
      const coords: L.LatLngTuple[] = (g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : g.coordinates[0]).map(flip);
      all.push(...coords);
      const plot = plots.find((p) => p._id === f.plotId);
      const color = overlay && f.kind === 'plot' ? healthColor(plot) : COLOR[f.kind];
      const layer = g.type === 'Point' ? L.circleMarker(coords[0], { radius: 7, color, fillOpacity: 0.9 })
        : g.type === 'LineString' ? L.polyline(coords, { color, weight: 3, dashArray: '6 4' })
        : L.polygon(coords, { color, fillOpacity: overlay && f.kind === 'plot' ? 0.55 : f.kind === 'boundary' ? 0.05 : 0.2 });
      // Text is set as a node so record names are never treated as HTML.
      const label = document.createElement('span');
      label.textContent = `${f.name} (${f.kind})${overlay && plot ? ` · simulated ${plot.healthStatus}` : ''}`;
      layer.bindTooltip(label).addTo(group);
    }
    if (!fitted.current && all.length) { map.current!.fitBounds(all, { padding: [30, 30] }); fitted.current = true; }
  }, [features, plots, overlay]);

  useEffect(() => {
    const group = draft.current!;
    group.clearLayers();
    if (!tool) return;
    const coords = points.map((c): L.LatLngTuple => [c[1], c[0]]);
    coords.forEach((c) => L.circleMarker(c, { radius: 4, color: COLOR[tool] }).addTo(group));
    if (coords.length > 1) (isArea(tool) ? L.polygon(coords, { color: COLOR[tool] }) : L.polyline(coords, { color: COLOR[tool] })).addTo(group);
  }, [points, tool]);

  const start = (t: Tool) => { setTool(t); setPoints([]); };
  const point = tool && !isArea(tool) && !isLine(tool);
  const ready = point ? points.length >= 1 : isLine(tool) ? points.length >= 2 : points.length >= 3;
  const measurement = isArea(tool) && points.length >= 3 ? `Area ${acres(ringAreaM2([...points, points[0]]))}` : isLine(tool) && points.length >= 2 ? `Length ${formatNumber(Math.round(lineLengthM(points)))} m` : '';

  const save = () => void run(async () => {
    const geometry = isArea(tool) ? { type: 'Polygon', coordinates: [[...points, points[0]]] } : isLine(tool) ? { type: 'LineString', coordinates: points } : { type: 'Point', coordinates: points[points.length - 1] };
    await api.post('/geo-features', { farmId, kind: tool, name: name || titleCase(tool), geometry, plotId });
    start('');
    setName('');
  }, 'Saved to the map.');

  const search = () => void run(async () => setResults((await api.get('/geo-features/search', { params: { q: query } })).data.data));
  const exportFile = () => void run(async () => {
    const res = await api.get('/geo-features/export', { params: { farmId } });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/geo+json' }));
    a.download = 'farm.geojson';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  const importFile = (file?: File) => file && void run(async () => {
    let collection: unknown;
    try { collection = JSON.parse(await file.text()); } catch { toast('danger', 'That file is not valid JSON.'); return; }
    await api.post('/geo-features/import', { farmId, collection });
    fitted.current = false;
  }, 'Imported.');

  return (
    <div className="space-y-5">
      <PageHeader title="Farm Map" description="Draw boundaries, plots, pipelines, reservoirs and sensor positions." />
      {!SATELLITE && <InlineBanner tone="info">No satellite provider is configured, so only the street map is shown. Vegetation indices need suitable multispectral imagery and are not available.</InlineBanner>}
      <Panel title="Map">
        <form className="flex flex-wrap gap-2 mb-2" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <input className="ft-input flex-1 min-w-[12rem]" aria-label="Search location" placeholder="Search a village or town" value={query} minLength={3} onChange={(e) => setQuery(e.target.value)} />
          <button type="submit" className="ft-btn-secondary">Search</button>
        </form>
        {results.length > 0 && <ul className="mb-2 text-sm">{results.map((r) => <li key={`${r.lat},${r.lng}`}><button type="button" className="underline text-left" onClick={() => { map.current!.setView([r.lat, r.lng], 16); setResults([]); }}>{r.name}</button></li>)}</ul>}
        <div className="flex flex-wrap gap-1.5 mb-2">
          {DRAW.map((t) => <button key={t} type="button" aria-pressed={tool === t} className={tool === t ? 'ft-btn-primary !py-1 !text-xs' : 'ft-btn-secondary !py-1 !text-xs'} onClick={() => start(tool === t ? '' : t)}>{t === 'measure' ? 'Measure distance' : `Add ${t}`}</button>)}
          <label className="flex items-center gap-2 text-xs ml-auto"><input type="checkbox" className="accent-forest" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} />Simulated crop health overlay</label>
        </div>
        {tool && (
          <div className="flex flex-wrap items-end gap-2 mb-2">
            <span className="text-xs text-muted">Click the map to add points. {measurement}</span>
            {tool !== 'measure' && <input className="ft-input !w-auto" aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />}
            {tool === 'plot' && <select className="ft-input !w-auto" aria-label="Linked twin plot" value={plotId} onChange={(e) => setPlotId(e.target.value)}><option value="">Not linked to a twin plot</option>{plots.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select>}
            <button type="button" className="ft-btn-secondary !py-1 !text-xs" disabled={!points.length} onClick={() => setPoints((p) => p.slice(0, -1))}>Undo point</button>
            {tool !== 'measure' && <button type="button" className="ft-btn-primary !py-1 !text-xs" disabled={!ready} onClick={save}>Save</button>}
          </div>
        )}
        <div ref={holder} className="h-[28rem] rounded-md border border-line dark:border-darkline z-0" />
        {overlay && <p className="text-xs text-amber mt-1">The overlay colours come from the digital twin, not from imagery of your land.</p>}
      </Panel>
      <Panel title="Saved features" actions={<div className="flex gap-2"><button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={exportFile}>Export GeoJSON</button><label className="ft-btn-secondary !py-1 !text-xs cursor-pointer">Import GeoJSON<input type="file" accept=".geojson,.json,application/geo+json" className="sr-only" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} /></label></div>}>
        <Table head={['Name', 'Kind', 'Size', '']} rows={features.map((f) => [f.name, titleCase(f.kind), f.areaM2 ? acres(f.areaM2) : f.lengthM ? `${formatNumber(f.lengthM)} m` : '—', <button type="button" className="text-xs text-danger underline" onClick={() => confirm(`Delete "${f.name}"?`) && void run(() => api.delete(`/geo-features/${f._id}`))}>Delete</button>])} />
      </Panel>
    </div>
  );
}
export const MapPage = () => <FarmGate>{(id) => <FarmMap key={id} farmId={id} />}</FarmGate>;
