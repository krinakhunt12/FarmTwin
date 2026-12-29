import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { AlertTriangle, ArrowDown, ArrowUp, Droplets, FlaskConical, GripVertical, Plus, Sprout, ThermometerSun, Tractor, Wallet } from 'lucide-react';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';
import { EmptyState, ErrorState, LoadingScreen, PageHeader, Panel, SimulatedBadge, StatCard, StatusBadge } from '../components/UI';
import { CROP_COLORS } from '../components/Farm2DBuilder';
import { useTx } from '../locales/useTx';
import { cn, formatDateShort, formatInr, formatTimeShort, titleCase } from '../utils/format';

interface PlotSummary {
  id: string; farmId: string; name: string; cropName: string; areaInAcres: number; growthPercent: number; growthStage: string;
  soilMoisture: number; healthStatus: string; estimatedYieldKg: number; gridX: number; gridY: number; gridW: number; gridH: number;
}

interface DashboardData {
  selectedFarm: { id: string; name: string } | null;
  totalFarms: number; totalAreaAcres: number; totalCultivatedAcres: number; activeCropsCount: number;
  soilHealthScore: number; avgSoilMoisture: number; currentTemperature: number | null; totalEstimatedYieldKg: number;
  estimatedRevenueInr: number; totalExpensesInr: number; activeAlerts: number;
  upcomingIrrigation?: { scheduledAt: string } | null;
  expenseByCategory: Array<{ category: string; amount: number }>;
  waterByDay: Array<{ day: string; liters: number }>;
  trendReadings: Array<{ time: string; soilMoisture: number; airTemperature: number; humidity: number; waterTankLevel: number }>;
  plotsSummary: PlotSummary[];
  yieldByPlot: Array<{ name: string; worst: number; expected: number; best: number }>;
  growthTimeline: Array<{ id: string; cropName: string; plotName: string; growthPercent: number; expectedHarvestAt: string }>;
  weather: { temperatureC: number; humidityPercent: number; windSpeedKmh: number; rainProbabilityPercent: number; source: string; recordedAt: string } | null;
  activities: Array<{ at: string; text: string }>;
  recommendations: Array<{ _id: string; title: string; severity: string; suggestedAction: string }>;
}

const DEFAULT_ORDER = ['overview', 'moisture', 'climate', 'plots', 'water', 'expenses', 'yield', 'growth', 'weather', 'activity', 'recommendations'];
const SPAN: Record<string, string> = {
  overview: 'lg:col-span-6', moisture: 'lg:col-span-6', climate: 'lg:col-span-6', plots: 'lg:col-span-12', water: 'lg:col-span-6',
  expenses: 'lg:col-span-6', yield: 'lg:col-span-6', growth: 'lg:col-span-6', weather: 'lg:col-span-3', activity: 'lg:col-span-3', recommendations: 'lg:col-span-12',
};

/** Keeps the saved order but drops unknown ids and appends new widgets. */
function normaliseOrder(saved?: string[]): string[] {
  const known = (saved ?? []).filter((id) => DEFAULT_ORDER.includes(id));
  return [...new Set([...known, ...DEFAULT_ORDER])];
}

function Chart({ empty, children }: { empty: boolean; children: React.ReactElement }) {
  if (empty) return <div className="h-[220px] grid place-items-center text-sm text-muted">No data yet. Run a simulation or add records.</div>;
  return <div className="h-[220px]"><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>;
}

export function DashboardPage() {
  const tx = useTx();
  const { user, setUser } = useAuthStore();
  const { selectedFarmId } = useUIStore();
  const [order, setOrder] = useState(() => normaliseOrder(user?.dashboardLayout));
  const [arranging, setArranging] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-summary', selectedFarmId],
    queryFn: async () => (await api.get('/farms/dashboard/summary', { params: { farmId: selectedFarmId ?? undefined } })).data.data as DashboardData,
  });

  const reorder = (id: string, to: number) => {
    const next = order.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
    setOrder(next);
  };

  const finishArranging = async () => {
    setArranging(false);
    const res = await api.patch('/users/preferences', { dashboardLayout: order });
    setUser(res.data.data);
  };

  if (isLoading) return <LoadingScreen />;
  if (error || !data) return <ErrorState message="Unable to load the dashboard." onRetry={() => void refetch()} />;
  if (data.totalFarms === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Farm Command Center" description="Your dashboard fills in once you have a farm." />
        <EmptyState icon={<Tractor className="w-6 h-6" />} title="No farms found"
          description="Create your first digital twin to unlock sensors, irrigation planning, yield estimates and What-If scenarios."
          action={<Link to="/farms/create" className="ft-btn-primary"><Plus className="w-4 h-4" /> {tx('Create Farm')}</Link>} />
      </div>
    );
  }

  const trend = data.trendReadings.map((r) => ({ ...r, label: formatTimeShort(r.time) }));
  const axis = { tick: { fontSize: 11 }, stroke: '#647067' };
  const grid = <CartesianGrid strokeDasharray="3 3" stroke="#647067" strokeOpacity={0.2} />;
  const farmPlots = data.plotsSummary.filter((p) => p.farmId === data.selectedFarm?.id);

  const widgets: Record<string, { title: string; subtitle?: string; body: ReactNode }> = {
    overview: {
      title: 'Farm Overview',
      subtitle: data.selectedFarm?.name,
      body: farmPlots.length === 0 ? <p className="text-sm text-muted">No plots yet. <Link to="/builder" className="underline">Add one</Link>.</p> : (
        <Link to="/builder" className="grid gap-1.5 h-[220px]" style={{ gridTemplateColumns: 'repeat(6, 1fr)', gridTemplateRows: 'repeat(4, 1fr)' }}>
          {farmPlots.map((p) => (
            <span key={p.id} title={`${p.name}: ${p.cropName}, moisture ${p.soilMoisture}%`} className="rounded p-2 text-white text-[11px] overflow-hidden"
              style={{ gridColumn: `${p.gridX + 1} / span ${p.gridW}`, gridRow: `${p.gridY + 1} / span ${p.gridH}`, background: CROP_COLORS[p.cropName] ?? '#5F7340' }}>
              <strong className="block truncate">{p.cropName}</strong>{p.soilMoisture}% moist
            </span>
          ))}
        </Link>
      ),
    },
    moisture: {
      title: 'Soil Moisture & Tank Level',
      subtitle: `Simulated · ${data.selectedFarm?.name ?? ''}`,
      body: (
        <Chart empty={!trend.length}>
          <AreaChart data={trend}>{grid}<XAxis dataKey="label" {...axis} /><YAxis domain={[0, 100]} {...axis} /><Tooltip /><Legend />
            <Area dataKey="soilMoisture" name="Moisture %" stroke="#4C9ED9" fill="#4C9ED9" fillOpacity={0.18} />
            <Area dataKey="waterTankLevel" name="Tank %" stroke="#738A52" fill="#738A52" fillOpacity={0.08} />
          </AreaChart>
        </Chart>
      ),
    },
    climate: {
      title: 'Temperature & Humidity',
      body: (
        <Chart empty={!trend.length}>
          <LineChart data={trend}>{grid}<XAxis dataKey="label" {...axis} /><YAxis {...axis} /><Tooltip /><Legend />
            <Line dataKey="airTemperature" name="Temp °C" stroke="#E6A23C" strokeWidth={2} dot={false} />
            <Line dataKey="humidity" name="Humidity %" stroke="#738A52" strokeWidth={2} dot={false} />
          </LineChart>
        </Chart>
      ),
    },
    water: {
      title: 'Water Consumption',
      subtitle: 'Logged irrigation per day (litres)',
      body: (
        <Chart empty={!data.waterByDay.length}>
          <BarChart data={data.waterByDay.map((d) => ({ ...d, label: d.day.slice(5) }))}>{grid}<XAxis dataKey="label" {...axis} /><YAxis {...axis} /><Tooltip />
            <Bar dataKey="liters" name="Litres" fill="#4C9ED9" />
          </BarChart>
        </Chart>
      ),
    },
    expenses: {
      title: 'Expense Distribution',
      subtitle: `Total ${formatInr(data.totalExpensesInr)}`,
      body: (
        <Chart empty={!data.expenseByCategory.length}>
          <BarChart data={data.expenseByCategory.map((e) => ({ ...e, label: titleCase(e.category) }))} layout="vertical">{grid}
            <XAxis type="number" {...axis} /><YAxis type="category" dataKey="label" width={96} {...axis} /><Tooltip formatter={(v: number) => formatInr(v)} />
            <Bar dataKey="amount" name="Amount" fill="#738A52" />
          </BarChart>
        </Chart>
      ),
    },
    yield: {
      title: 'Yield Estimate',
      subtitle: 'Heuristic worst / expected / best (kg)',
      body: (
        <Chart empty={!data.yieldByPlot.length}>
          <BarChart data={data.yieldByPlot}>{grid}<XAxis dataKey="name" {...axis} /><YAxis {...axis} /><Tooltip /><Legend />
            <Bar dataKey="worst" name="Worst" fill="#E6A23C" /><Bar dataKey="expected" name="Expected" fill="#738A52" /><Bar dataKey="best" name="Best" fill="#4C9ED9" />
          </BarChart>
        </Chart>
      ),
    },
    growth: {
      title: 'Crop Growth Timeline',
      body: data.growthTimeline.length === 0 ? <p className="text-sm text-muted">No active crop cycles.</p> : (
        <ul className="space-y-3">
          {data.growthTimeline.map((c) => (
            <li key={c.id}>
              <div className="flex justify-between text-xs mb-1"><span>{c.cropName} · {c.plotName}</span><span className="font-mono-num text-muted">{c.growthPercent.toFixed(0)}% · harvest {formatDateShort(c.expectedHarvestAt)}</span></div>
              <div className="h-2 rounded-sm bg-sand-dark dark:bg-[#23362B]"><div className="h-full rounded-sm bg-olive dark:bg-lime transition-[width] duration-700" style={{ width: `${c.growthPercent}%` }} /></div>
            </li>
          ))}
        </ul>
      ),
    },
    weather: {
      title: 'Weather',
      body: data.weather ? (
        <div className="space-y-2 text-sm">
          <div className="font-mono-num text-3xl">{data.weather.temperatureC}°C</div>
          <div>Humidity {data.weather.humidityPercent}% · Wind {data.weather.windSpeedKmh} km/h</div>
          <div>Rain probability {data.weather.rainProbabilityPercent}%</div>
          <div className="text-xs text-muted">{data.weather.source}<br />{new Date(data.weather.recordedAt).toLocaleString('en-IN')}</div>
        </div>
      ) : <p className="text-sm text-muted">No weather fetched yet. <Link to="/weather" className="underline">Open Weather</Link>.</p>,
    },
    activity: {
      title: 'Recent Activity',
      body: data.activities.length === 0 ? <p className="text-sm text-muted">Nothing recorded yet.</p> : (
        <ul className="space-y-2 text-xs">
          {data.activities.map((a) => <li key={a.at + a.text}><span className="text-muted font-mono-num">{formatDateShort(a.at)}</span><br />{a.text}</li>)}
        </ul>
      ),
    },
    plots: {
      title: 'Active Plots & Crop Growth',
      body: (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line dark:border-darkline text-[11px] font-mono uppercase text-muted text-left">
              {['Plot', 'Crop', 'Stage', 'Moisture', 'Est. yield', 'Health'].map((h) => <th key={h} className="py-2 pr-3">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-line dark:divide-darkline">
              {data.plotsSummary.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-medium">{p.name}</td><td className="py-2 pr-3">{p.cropName}</td>
                  <td className="py-2 pr-3">{titleCase(p.growthStage)} <span className="font-mono-num text-muted">{p.growthPercent.toFixed(1)}%</span></td>
                  <td className="py-2 pr-3 font-mono-num">{p.soilMoisture}%</td>
                  <td className="py-2 pr-3 font-mono-num">{p.estimatedYieldKg.toLocaleString('en-IN')} kg</td>
                  <td className="py-2"><StatusBadge status={p.healthStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ),
    },
    recommendations: {
      title: 'Smart Recommendations',
      body: data.recommendations.length === 0 ? <p className="text-sm text-muted">No active recommendations.</p> : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.recommendations.map((r) => (
            <div key={r._id} className="p-3 rounded-md border border-line dark:border-darkline space-y-1.5">
              <StatusBadge status={r.severity} />
              <div className="text-sm font-semibold">{r.title}</div>
              <div className="text-xs text-muted">{r.suggestedAction}</div>
            </div>
          ))}
        </div>
      ),
    },
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Farm Command Center"
        description={`${data.totalFarms} farms · ${data.totalAreaAcres} acres · ${data.totalCultivatedAcres} acres cultivated`}
        badge={<SimulatedBadge />}
        actions={
          <>
            <button type="button" className="ft-btn-secondary" onClick={() => (arranging ? void finishArranging() : setArranging(true))}>
              {tx(arranging ? 'Done Arranging' : 'Customize Layout')}
            </button>
            <Link to="/what-if" className="ft-btn-accent"><FlaskConical className="w-4 h-4" /> What-If Lab</Link>
            <Link to="/farms/create" className="ft-btn-primary"><Plus className="w-4 h-4" /> {tx('New Farm')}</Link>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
        <StatCard label="Total Farms" value={data.totalFarms} tone="forest" icon={<Tractor className="w-4 h-4" />} />
        <StatCard label="Cultivated Area" value={data.totalCultivatedAcres} decimals={1} suffix=" ac" tone="forest" />
        <StatCard label="Active Crops" value={data.activeCropsCount} tone="forest" icon={<Sprout className="w-4 h-4" />} />
        <StatCard label="Soil Health" value={data.soilHealthScore} suffix="/100" tone="forest" sublabel="From simulated crop stress" />
        <StatCard label="Avg Moisture" value={data.avgSoilMoisture} decimals={1} suffix="%" tone="water" icon={<Droplets className="w-4 h-4" />} />
        <StatCard label="Air Temp" value={data.currentTemperature ?? '—'} decimals={1} suffix="°C" tone="amber" icon={<ThermometerSun className="w-4 h-4" />} />
        <StatCard label="Est. Yield" value={data.totalEstimatedYieldKg} suffix=" kg" tone="forest" sublabel="Heuristic model" />
        <StatCard label="Est. Revenue" value={data.estimatedRevenueInr} prefix="₹" tone="forest" icon={<Wallet className="w-4 h-4" />} />
        <StatCard label="Total Expenses" value={data.totalExpensesInr} prefix="₹" tone="amber" />
        <StatCard label="Upcoming Irrigation" value={data.upcomingIrrigation ? formatDateShort(data.upcomingIrrigation.scheduledAt) : '—'} tone="water" />
        <StatCard label="Active Alerts" value={data.activeAlerts} tone={data.activeAlerts ? 'danger' : 'forest'} icon={<AlertTriangle className="w-4 h-4" />} />
      </div>

      <div className="grid lg:grid-cols-12 lg:grid-flow-row-dense gap-5">
        {order.map((id, index) => (
          <div
            key={id}
            className={cn(SPAN[id], 'min-w-0', arranging && 'ring-2 ring-dashed ring-olive rounded-md cursor-grab')}
            draggable={arranging}
            onDragStart={() => setDragged(id)}
            onDragOver={(e) => arranging && e.preventDefault()}
            onDrop={() => dragged && dragged !== id && reorder(dragged, index)}
          >
            <Panel className="h-full" title={widgets[id].title} subtitle={widgets[id].subtitle}
              actions={arranging ? (
                <div className="flex items-center gap-1">
                  <GripVertical className="w-4 h-4 text-muted" />
                  <button type="button" aria-label={`Move ${widgets[id].title} earlier`} className="p-1 border border-line rounded" onClick={() => reorder(id, index - 1)}><ArrowUp className="w-3 h-3" /></button>
                  <button type="button" aria-label={`Move ${widgets[id].title} later`} className="p-1 border border-line rounded" onClick={() => reorder(id, index + 1)}><ArrowDown className="w-3 h-3" /></button>
                </div>
              ) : undefined}>
              {widgets[id].body}
            </Panel>
          </div>
        ))}
      </div>
    </div>
  );
}
