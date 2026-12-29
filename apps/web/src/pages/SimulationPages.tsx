import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CloudRain,
  Droplets,
  Pause,
  Play,
  Radio,
  SkipForward,
  Sprout,
  TriangleAlert,
} from 'lucide-react';
const GROWTH_STAGE_ORDER = [
  'land_preparation',
  'sowing',
  'germination',
  'vegetative',
  'flowering',
  'crop_development',
  'maturity',
  'harvesting',
] as const;
import { api } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import {
  EmptyState,
  InlineBanner,
  LoadingScreen,
  PageHeader,
  SimulatedBadge,
  StatCard,
  StatusBadge,
  ErrorState,
  Panel,
} from '../components/UI';
import { CropArt } from '../components/CropArt';
import { useFarm } from '../hooks/useFarm';
import { formatDateShort, formatTimeShort, titleCase } from '../utils/format';

export function SensorsPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const [seed, setSeed] = useState('saurashtra-2026');
  const [speed, setSpeed] = useState(1);
  const [season, setSeason] = useState('kharif');
  const [simulateRainfall, setSimulateRainfall] = useState(false);

  const { data: sim } = useQuery({
    queryKey: ['sim-status', selectedFarmId],
    queryFn: async () => (await api.get(`/simulations/${selectedFarmId}/status`)).data.data,
    enabled: Boolean(selectedFarmId),
    refetchInterval: 5000,
  });

  const { data: sensors = [], isLoading } = useQuery({
    queryKey: ['sensors', selectedFarmId],
    queryFn: async () => (await api.get(`/sensors?farmId=${selectedFarmId}`)).data.data,
    enabled: Boolean(selectedFarmId),
    refetchInterval: 6000,
  });

  const { data: readings = [] } = useQuery({
    queryKey: ['sensor-readings', selectedFarmId],
    queryFn: async () => (await api.get(`/sensor-readings?farmId=${selectedFarmId}&limit=40`)).data.data,
    enabled: Boolean(selectedFarmId),
    refetchInterval: 6000,
  });

  const start = async () => {
    await api.post('/simulations/start', {
      farmId: selectedFarmId,
      seed,
      speedMultiplier: speed,
      intervalMs: 4000,
      season,
      simulateRainfall,
    });
    void qc.invalidateQueries({ queryKey: ['sim-status', selectedFarmId] });
    void qc.invalidateQueries({ queryKey: ['sensor-readings', selectedFarmId] });
  };

  const pause = async () => {
    await api.post('/simulations/pause', { farmId: selectedFarmId });
    void qc.invalidateQueries({ queryKey: ['sim-status', selectedFarmId] });
  };

  const tick = async () => {
    await api.post('/simulations/tick', { farmId: selectedFarmId });
    void qc.invalidateQueries({ queryKey: ['sensors', selectedFarmId] });
    void qc.invalidateQueries({ queryKey: ['sensor-readings', selectedFarmId] });
  };

  const toggleFault = async (id: string, faultInjection: boolean) => {
    await api.patch(`/sensors/${id}`, { faultInjection: !faultInjection });
    void qc.invalidateQueries({ queryKey: ['sensors', selectedFarmId] });
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to monitor virtual IoT sensors." />;
  if (isLoading) return <LoadingScreen />;

  const series = readings.map((r: Record<string, string | number>) => ({
    ...r,
    time: formatTimeShort(String(r.timestamp)),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Virtual IoT Sensors"
        description="Coupled physics-driven sensor telemetry (seeded PRNG). All readings are simulated software output — not physical hardware."
        badge={<SimulatedBadge label={sim?.status === 'running' ? 'Live Streaming' : 'Paused'} />}
        actions={
          <>
            <button type="button" onClick={tick} className="ft-btn-secondary">
              <SkipForward className="w-4 h-4" /> Step Tick
            </button>
            {sim?.status === 'running' ? (
              <button type="button" onClick={pause} className="ft-btn-primary">
                <Pause className="w-4 h-4" /> Pause Sim
              </button>
            ) : (
              <button type="button" onClick={start} className="ft-btn-accent">
                <Play className="w-4 h-4" /> Start Live Sim
              </button>
            )}
          </>
        }
      />

      {/* Simulation Controls */}
      <div className="ft-panel p-4 flex flex-wrap items-end gap-4">
        <div>
          <label className="ft-label">Scenario Seed</label>
          <input value={seed} onChange={(e) => setSeed(e.target.value)} className="ft-input font-mono !w-44" />
        </div>
        <div>
          <label className="ft-label" htmlFor="speed">Speed: simulated time per tick</label>
          <select id="speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="ft-input !w-40">
            <option value={1}>1 hour</option><option value={6}>6 hours</option><option value={12}>12 hours</option><option value={24}>1 day</option>
          </select>
        </div>
        <div>
          <label className="ft-label" htmlFor="season">Season</label>
          <select id="season" value={season} onChange={(e) => setSeason(e.target.value)} className="ft-input !w-32">
            <option value="kharif">Kharif</option><option value="rabi">Rabi</option><option value="zaid">Zaid</option><option value="annual">Annual</option>
          </select>
        </div>
        <AddSensor farmId={selectedFarmId} />
        <label className="flex items-center gap-2 text-xs font-medium pb-2 cursor-pointer">
          <input type="checkbox" checked={simulateRainfall} onChange={(e) => setSimulateRainfall(e.target.checked)} className="accent-water" />
          <CloudRain className="w-4 h-4 text-water" /> Force Rainfall Event
        </label>
        <div className="ml-auto text-xs font-mono text-muted pb-2">
          Ticks: {sim?.tickCount ?? 0} · Hour: {sim?.simulatedHour ?? 0}:00
        </div>
      </div>

      {/* Sensor Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
        {sensors.map((s: { _id: string; name: string; type: string; lastValue: number; unit: string; status: string; faultInjection: boolean }) => (
          <div key={s._id} className="ft-panel p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Radio className="w-3.5 h-3.5 text-olive" />
              <StatusBadge status={s.status} />
            </div>
            <div className="text-xs text-muted truncate">{s.name}</div>
            <div className="font-mono-num text-2xl font-semibold">
              {s.lastValue}
              <span className="text-xs text-muted ml-1">{s.unit}</span>
            </div>
            <button
              type="button"
              onClick={() => toggleFault(s._id, s.faultInjection)}
              className="text-[11px] font-mono text-muted hover:text-danger flex items-center gap-1 pt-1"
            >
              <TriangleAlert className="w-3 h-3" />
              {s.faultInjection ? 'Clear Fault' : 'Inject Fault'}
            </button>
            <button type="button" className="text-[11px] font-mono text-muted hover:text-danger" onClick={async () => {
              if (!confirm(`Remove ${s.name}?`)) return;
              await api.delete(`/sensors/${s._id}`);
              void qc.invalidateQueries({ queryKey: ['sensors', selectedFarmId] });
            }}>Remove</button>
          </div>
        ))}
      </div>

      {/* Telemetry Charts */}
      <div className="grid lg:grid-cols-2 gap-5">
        <div className="ft-panel p-5">
          <h3 className="text-sm font-semibold mb-3">Soil Moisture &amp; Rainfall Coupling</h3>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E1E6DC" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Area type="monotone" dataKey="soilMoisture" name="Moisture %" stroke="#4C9ED9" fill="#4C9ED9" fillOpacity={0.2} />
                <Area type="monotone" dataKey="rainfall" name="Rainfall mm" stroke="#183D2B" fill="#738A52" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="ft-panel p-5">
          <h3 className="text-sm font-semibold mb-3">NPK Nutrients Trend (mg/kg)</h3>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E1E6DC" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Line type="monotone" dataKey="nitrogen" name="N" stroke="#183D2B" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="phosphorus" name="P" stroke="#E6A23C" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="potassium" name="K" stroke="#4C9ED9" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CropsPage() {
  const [search, setSearch] = useState('');
  const [season, setSeason] = useState('');
  const { data: crops = [], isLoading } = useQuery({
    queryKey: ['crops', search, season],
    queryFn: async () => (await api.get(`/crops?search=${encodeURIComponent(search)}&season=${season}`)).data.data,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Crop Database"
        description="14+ regional crop profiles with illustrative temperature, moisture, pH, NPK, and baseline yield parameters."
        badge={<SimulatedBadge label="Illustrative Defaults" />}
      />

      <div className="flex flex-wrap gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search crop or scientific name..." className="ft-input max-w-sm" />
        <select value={season} onChange={(e) => setSeason(e.target.value)} className="ft-input !w-auto">
          <option value="">All Seasons</option>
          <option value="kharif">Kharif</option>
          <option value="rabi">Rabi</option>
          <option value="zaid">Zaid</option>
          <option value="annual">Annual</option>
        </select>
      </div>

      {isLoading ? (
        <LoadingScreen />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {crops.map((c: {
            _id: string;
            name: string;
            scientificName: string;
            color: string;
            seasons: string[];
            growthDurationDays: number;
            tempOptimalMin: number;
            tempOptimalMax: number;
            moistureOptimalMin: number;
            moistureOptimalMax: number;
            phOptimalMin: number;
            phOptimalMax: number;
            waterRequirementMm: number;
            baselineYieldKgPerAcre: number;
            defaultPricePerKgInr: number;
            commonRisks: string[];
          }) => (
            <div key={c._id} className="ft-panel p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CropArt name={c.name} color={c.color} imageUrl={(c as { imageUrl?: string }).imageUrl} />
                  <div>
                    <h3 className="text-base font-bold">{c.name}</h3>
                    <div className="text-xs italic text-muted">{c.scientificName}</div>
                  </div>
                </div>
                <span className="ft-badge bg-sand text-forest border-line">{c.seasons.join(', ')}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs pt-2 border-t border-line dark:border-darkline">
                <div><span className="text-muted">Duration:</span> <strong className="font-mono-num">{c.growthDurationDays} d</strong></div>
                <div><span className="text-muted">Water:</span> <strong className="font-mono-num">{c.waterRequirementMm} mm</strong></div>
                <div><span className="text-muted">Temp Opt:</span> <strong className="font-mono-num">{c.tempOptimalMin}–{c.tempOptimalMax}°C</strong></div>
                <div><span className="text-muted">Moisture:</span> <strong className="font-mono-num">{c.moistureOptimalMin}–{c.moistureOptimalMax}%</strong></div>
                <div><span className="text-muted">Soil pH:</span> <strong className="font-mono-num">{c.phOptimalMin}–{c.phOptimalMax}</strong></div>
                <div><span className="text-muted">Base Yield:</span> <strong className="font-mono-num">{c.baselineYieldKgPerAcre} kg/ac</strong></div>
              </div>
              <div className="text-[11px] text-muted pt-1">
                Key risks: {c.commonRisks.join(' · ')}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CropGrowthPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const { data: farm } = useFarm(selectedFarmId);
  const { data: crops = [] } = useQuery({
    queryKey: ['crops', 'all'],
    queryFn: async () => (await api.get('/crops')).data.data as Array<{ name: string; color: string; growthDurationDays: number }>,
  });
  const { data: cycles = [], isLoading, error, refetch } = useQuery({
    queryKey: ['crop-cycles', selectedFarmId],
    queryFn: async () => (await api.get(`/crop-cycles?farmId=${selectedFarmId}`)).data.data as Array<{
      _id: string; plotId: string; cropName: string; season: string; growthPercent: number; currentStage: string;
      expectedHarvestAt: string; status: string; stressHistory?: Array<{ date: string; stressScore: number }>;
    }>,
    enabled: Boolean(selectedFarmId),
  });

  const advance = async (cycleId: string) => {
    await api.post(`/crop-cycles/${cycleId}/advance`, { deltaPercent: 10 });
    void qc.invalidateQueries({ queryKey: ['crop-cycles', selectedFarmId] });
    void qc.invalidateQueries({ queryKey: ['farm-detail', selectedFarmId] });
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (error) return <ErrorState message="Crop cycles could not be loaded." onRetry={() => void refetch()} />;
  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader title="Crop Growth Simulator" description="Eight stages from land preparation to harvest, driven by temperature, moisture, nutrients and light." badge={<SimulatedBadge />} />
      {cycles.length === 0 && <EmptyState title="No data yet" description="Add a plot in the Farm Builder to start a crop cycle." />}
      <div className="space-y-5">
        {cycles.map((c) => {
          const currentIdx = Math.max(0, GROWTH_STAGE_ORDER.indexOf(c.currentStage as (typeof GROWTH_STAGE_ORDER)[number]));
          const profile = crops.find((x) => x.name === c.cropName);
          const plot = farm?.plots?.find((p: { _id: string }) => p._id === c.plotId);
          const stress = c.stressHistory?.length ? c.stressHistory[c.stressHistory.length - 1].stressScore : plot?.stressScore;
          const daysLeft = profile ? Math.ceil(((100 - c.growthPercent) / 100) * profile.growthDurationDays) : null;
          return (
            <div key={c._id} className="ft-panel p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <CropArt name={c.cropName} color={profile?.color} growth={c.growthPercent} size={72} />
                <div className="flex-1 min-w-[180px]">
                  <div className="flex items-center gap-2"><h3 className="text-lg font-bold">{c.cropName}</h3><StatusBadge status={c.status} /></div>
                  <div className="text-xs text-muted">{plot?.name ?? 'Plot'} · {titleCase(c.season)} · {titleCase(c.currentStage)}</div>
                </div>
                <dl className="flex gap-5 text-xs">
                  <div><dt className="text-muted">Growth</dt><dd className="font-mono-num text-lg">{c.growthPercent.toFixed(1)}%</dd></div>
                  <div><dt className="text-muted">Days left</dt><dd className="font-mono-num text-lg">{c.status === 'active' ? daysLeft ?? '—' : 0}</dd></div>
                  <div><dt className="text-muted">Stress</dt><dd className={`font-mono-num text-lg ${(stress ?? 0) > 55 ? 'text-danger' : ''}`}>{stress?.toFixed(0) ?? '—'}/100</dd></div>
                  <div><dt className="text-muted">Est. harvest</dt><dd className="font-mono-num text-lg">{formatDateShort(c.expectedHarvestAt)}</dd></div>
                </dl>
                {c.status === 'active' && <button type="button" onClick={() => advance(c._id)} className="ft-btn-accent !py-1.5 !text-xs">Simulate +10%</button>}
              </div>
              <ol className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                {GROWTH_STAGE_ORDER.map((stage, idx) => (
                  <li key={stage} aria-current={idx === currentIdx ? 'step' : undefined}
                    className={`p-2 rounded-md border text-[11px] font-medium transition-colors duration-500 ${
                      idx < currentIdx ? 'bg-forest text-white border-forest' : idx === currentIdx ? 'bg-lime text-forest border-forest' : 'text-muted border-line dark:border-darkline'}`}>
                    <span className="font-mono text-[10px] block">0{idx + 1}</span>{titleCase(stage)}
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AddSensor({ farmId }: { farmId: string }) {
  const qc = useQueryClient();
  return (
    <div>
      <label className="ft-label" htmlFor="add-sensor">Add sensor</label>
      <select id="add-sensor" value="" className="ft-input !w-44" onChange={async (e) => {
        const def = SENSOR_TYPES.find((t) => t.type === e.target.value);
        if (!def) return;
        await api.post('/sensors', { farmId, name: def.label, type: def.type, unit: def.unit, minLimit: def.min, maxLimit: def.max });
        void qc.invalidateQueries({ queryKey: ['sensors', farmId] });
      }}>
        <option value="">Choose type…</option>
        {SENSOR_TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
      </select>
    </div>
  );
}

const SENSOR_TYPES = [
  { type: 'soil_moisture', label: 'Soil moisture', unit: '%', min: 20, max: 85 },
  { type: 'soil_temperature', label: 'Soil temperature', unit: '°C', min: 10, max: 38 },
  { type: 'air_temperature', label: 'Air temperature', unit: '°C', min: 8, max: 43 },
  { type: 'humidity', label: 'Humidity', unit: '%', min: 20, max: 95 },
  { type: 'soil_ph', label: 'Soil pH', unit: 'pH', min: 5.5, max: 8.2 },
  { type: 'npk_nitrogen', label: 'Nitrogen', unit: 'mg/kg', min: 30, max: 250 },
  { type: 'npk_phosphorus', label: 'Phosphorus', unit: 'mg/kg', min: 15, max: 140 },
  { type: 'npk_potassium', label: 'Potassium', unit: 'mg/kg', min: 20, max: 200 },
  { type: 'light_intensity', label: 'Light intensity', unit: 'lux', min: 0, max: 100000 },
  { type: 'rainfall', label: 'Rainfall', unit: 'mm', min: 0, max: 50 },
  { type: 'water_tank_level', label: 'Tank level', unit: '%', min: 20, max: 100 },
  { type: 'water_flow', label: 'Water flow', unit: 'L/min', min: 0, max: 5000 },
];

export function IrrigationPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const [form, setForm] = useState({ plotId: '', method: 'drip', volume: 40000, when: '', duration: 60 });
  const farmQuery = <T,>(key: string, path: string) => ({
    queryKey: [key, selectedFarmId],
    queryFn: async () => (await api.get(`/irrigation/${path}?farmId=${selectedFarmId}`)).data.data as T,
    enabled: Boolean(selectedFarmId),
  });

  const { data: adviceRes, isLoading, error, refetch } = useQuery(farmQuery<IrrigationAdviceResponse>('irrigation-advice', 'advice'));
  const { data: schedules = [] } = useQuery(farmQuery<Array<{ _id: string; plotId: string; method: string; scheduledAt: string; volumeLiters: number; durationMinutes: number; status: string }>>('irrigation-schedules', 'schedules'));
  const { data: logs = [] } = useQuery(farmQuery<Array<{ _id: string; executedAt: string; method: string; volumeLiters: number; moistureBefore: number; moistureAfter: number; source: string }>>('irrigation-logs', 'logs'));

  const reload = () => ['irrigation-advice', 'irrigation-schedules', 'irrigation-logs', 'farm-detail'].forEach((k) => void qc.invalidateQueries({ queryKey: [k, selectedFarmId] }));
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch { /* the toast explains why */ }
    reload();
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  if (error) return <ErrorState message="Irrigation advice could not be loaded." onRetry={() => void refetch()} />;
  if (isLoading || !adviceRes) return <LoadingScreen />;

  const plots = adviceRes.plots;
  const plotId = form.plotId || plots[0]?.plotId || '';
  const nameOf = (id: string) => plots.find((p) => p.plotId === id)?.plotName ?? 'Plot';
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() + i * 86400000));
  const byMethod = ['drip', 'sprinkler', 'flood', 'manual'].map((m) => ({
    method: titleCase(m), liters: logs.filter((l) => l.method === m).reduce((t, l) => t + l.volumeLiters, 0),
  }));

  return (
    <div className="space-y-6">
      <PageHeader title="Smart Irrigation Management" description="Water-balance estimates from soil moisture, growth stage, soil type, weather and tank level." badge={<SimulatedBadge label="Simulated data" />}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={adviceRes.autoIrrigation} onChange={(e) => act(() => api.patch('/irrigation/auto', { farmId: selectedFarmId, enabled: e.target.checked }))} className="accent-forest" />
              Automatic simulated irrigation
            </label>
            <button type="button" className="ft-btn-secondary" onClick={() => act(() => api.post(`/farms/${selectedFarmId}/refill-tank`))}><Droplets className="w-4 h-4" /> Refill Tank</button>
          </>
        } />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Water Tank" value={adviceRes.tankLevelPercent} decimals={1} suffix="%" tone="water" />
        <StatCard label="Available water" value={adviceRes.tankAvailableLiters} suffix=" L" tone="water" />
        <StatCard label="Forecast rain (2 days)" value={adviceRes.forecastRainfallMm} decimals={1} suffix=" mm" tone="forest" />
        <StatCard label="Logged events" value={logs.length} tone="forest" />
      </div>

      <InlineBanner tone="warning">These are estimates, not validated agronomic advice. Check the soil and consult a local expert before operating pumps.</InlineBanner>

      <div className="grid md:grid-cols-2 gap-4">
        {plots.map((item) => (
          <div key={item.plotId} className="ft-panel p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold">{item.plotName}</h3>
                <div className="text-xs text-muted">{item.cropName} · moisture {item.currentMoisture}% · ET₀ {item.advice.et0MmPerDay} mm/day</div>
              </div>
              <StatusBadge status={item.advice.urgency === 'urgent' ? 'critical' : item.advice.urgency === 'soon' ? 'warning' : item.advice.urgency === 'scheduled' ? 'scheduled' : 'optimal'} />
            </div>
            <p className="text-xs text-muted leading-relaxed">{item.advice.reasoning}</p>
            {item.advice.waterShortageAlert && <InlineBanner tone="danger">Water shortage: the tank holds less than this cycle needs.</InlineBanner>}
            {item.advice.waterloggingWarning && <InlineBanner tone="warning">Waterlogging risk: do not irrigate.</InlineBanner>}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line dark:border-darkline text-xs">
              <span className="font-mono-num">
                {item.advice.recommendedVolumeLiters.toLocaleString('en-IN')} L · {item.advice.durationMinutes} min · {formatDateShort(item.advice.recommendedDate)}
              </span>
              <button type="button" disabled={!item.advice.recommendedVolumeLiters} className="ft-btn-primary !py-1.5 !text-xs"
                onClick={() => act(() => api.post('/irrigation/trigger', { farmId: selectedFarmId, plotId: item.plotId, method: item.method, volumeLiters: item.advice.recommendedVolumeLiters, durationMinutes: Math.min(720, Math.max(5, item.advice.durationMinutes)) }))}>
                <Droplets className="w-3.5 h-3.5" /> Irrigate Now
              </button>
            </div>
          </div>
        ))}
      </div>

      <Panel title="Manual or scheduled irrigation" subtitle="Leave the date empty to irrigate immediately.">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          const body = { farmId: selectedFarmId, plotId, method: form.method, volumeLiters: form.volume, durationMinutes: form.duration };
          void act(() => (form.when ? api.post('/irrigation/schedules', { ...body, scheduledAt: new Date(form.when).toISOString() }) : api.post('/irrigation/trigger', body)));
        }}>
          <label className="text-xs">Plot<select className="ft-input block" value={plotId} onChange={(e) => setForm({ ...form, plotId: e.target.value })}>{plots.map((p) => <option key={p.plotId} value={p.plotId}>{p.plotName}</option>)}</select></label>
          <label className="text-xs">Method<select className="ft-input block" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{['drip', 'sprinkler', 'flood', 'manual'].map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</select></label>
          <label className="text-xs">Litres<input type="number" min={1} required className="ft-input block !w-32 font-mono-num" value={form.volume} onChange={(e) => setForm({ ...form, volume: Number(e.target.value) })} /></label>
          <label className="text-xs">Minutes<input type="number" min={5} max={720} required className="ft-input block !w-24 font-mono-num" value={form.duration} onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })} /></label>
          <label className="text-xs">When<input type="datetime-local" className="ft-input block" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} /></label>
          <button type="submit" disabled={!plotId} className="ft-btn-primary">{form.when ? 'Schedule' : 'Irrigate Now'}</button>
        </form>
      </Panel>

      <Panel title="Irrigation calendar" subtitle="Next 14 days">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {days.map((d) => (
            <div key={d.toDateString()} className="rounded border border-line dark:border-darkline p-2 min-h-[76px] text-xs">
              <div className="font-mono-num text-muted">{d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</div>
              {schedules.filter((x) => x.status === 'scheduled' && new Date(x.scheduledAt).toDateString() === d.toDateString()).map((x) => (
                <button key={x._id} type="button" title="Cancel this schedule" onClick={() => confirm('Cancel this irrigation?') && act(() => api.delete(`/irrigation/schedules/${x._id}`))}
                  className="block w-full text-left mt-1 rounded bg-water/20 px-1.5 py-1">{nameOf(x.plotId)} · {Math.round(x.volumeLiters / 1000)} kL</button>
              ))}
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid lg:grid-cols-2 gap-5">
        <Panel title="Water used by method" subtitle="Litres, from the history">
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={byMethod}><CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="method" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip />
                <Area dataKey="liters" name="Litres" stroke="#4C9ED9" fill="#4C9ED9" fillOpacity={0.25} /></AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Water usage history">
          <div className="overflow-auto max-h-[220px]">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted uppercase"><th>Date</th><th>Method</th><th>Litres</th><th>Moisture</th><th>Source</th></tr></thead>
              <tbody className="divide-y divide-line dark:divide-darkline">
                {logs.map((l) => <tr key={l._id}><td className="py-1.5">{formatDateShort(l.executedAt)}</td><td className="capitalize">{l.method}</td><td className="font-mono-num">{l.volumeLiters.toLocaleString('en-IN')}</td><td className="font-mono-num">{l.moistureBefore}→{l.moistureAfter}%</td><td>{l.source}</td></tr>)}
              </tbody>
            </table>
            {logs.length === 0 && <p className="text-sm text-muted py-3">No irrigation recorded yet.</p>}
          </div>
        </Panel>
      </div>
    </div>
  );
}

interface IrrigationAdviceResponse {
  tankLevelPercent: number; tankAvailableLiters: number; autoIrrigation: boolean; forecastRainfallMm: number;
  plots: Array<{ plotId: string; plotName: string; cropName: string; currentMoisture: number; method: string; advice: {
    urgency: string; recommendedVolumeLiters: number; durationMinutes: number; et0MmPerDay: number; reasoning: string;
    recommendedDate: string; waterloggingWarning: boolean; waterShortageAlert: boolean;
  } }>;
}
