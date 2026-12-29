import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Droplets, MapPin, Plus, Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import type { BuilderPlot } from '../components/Farm2DBuilder';
import { useAuthStore } from '../stores/authStore';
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
import { convertAreaDisplay, formatInr, titleCase } from '../utils/format';

export function MyFarmsPage() {
  const { setSelectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['farms', search],
    queryFn: async () => (await api.get(`/farms?search=${encodeURIComponent(search)}`)).data.data,
  });

  const farms = (data ?? []) as Array<{
    _id: string;
    name: string;
    location: string;
    areaInAcres: number;
    areaUnit: 'acre' | 'hectare' | 'bigha';
    bighaToAcre: number;
    soilType: string;
    irrigationMethod: string;
    currentTankLevelPercent: number;
    plotCount: number;
    avgSoilMoisture: number;
    totalEstimatedYieldKg: number;
    isDemoData?: boolean;
  }>;

  const deleteFarm = async (id: string) => {
    if (!confirm('Delete this farm and all its plots, sensors, and records?')) return;
    await api.delete(`/farms/${id}`);
    void qc.invalidateQueries({ queryKey: ['farms'] });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Digital Farms"
        description="Manage farm twins, land units (acre, hectare, Gujarat bigha), soil types, and irrigation infrastructure."
        actions={
          <Link to="/farms/create" className="ft-btn-primary">
            <Plus className="w-4 h-4" /> Create Farm
          </Link>
        }
      />

      <div className="flex items-center gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search farms by name or location..."
          className="ft-input max-w-sm"
        />
      </div>

      {isLoading ? (
        <LoadingScreen />
      ) : farms.length === 0 ? (
        <EmptyState
          title="No farms found"
          description="Create a new farm twin to start simulating sensors, plots, irrigation, and crop yields."
          action={
            <Link to="/farms/create" className="ft-btn-primary">
              <Plus className="w-4 h-4" /> Create Farm
            </Link>
          }
        />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {farms.map((f) => (
            <div key={f._id} className="ft-panel p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold">{f.name}</h3>
                    <div className="text-xs text-muted flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3.5 h-3.5" /> {f.location}
                    </div>
                  </div>
                  {f.isDemoData && <SimulatedBadge label="Demo" />}
                </div>

                <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-line dark:border-darkline text-xs">
                  <div>
                    <div className="text-muted">Area</div>
                    <div className="font-mono-num font-semibold mt-0.5">{convertAreaDisplay(f.areaInAcres, f.areaUnit, f.bighaToAcre)}</div>
                  </div>
                  <div>
                    <div className="text-muted">Plots</div>
                    <div className="font-mono-num font-semibold mt-0.5">{f.plotCount}</div>
                  </div>
                  <div>
                    <div className="text-muted">Soil / Irrigation</div>
                    <div className="font-medium mt-0.5">{titleCase(f.soilType)} · {titleCase(f.irrigationMethod)}</div>
                  </div>
                  <div>
                    <div className="text-muted">Avg Moisture</div>
                    <div className="font-mono-num font-semibold text-water mt-0.5">{f.avgSoilMoisture}%</div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-line dark:border-darkline">
                <Link
                  to={`/farms/${f._id}`}
                  onClick={() => setSelectedFarmId(f._id)}
                  className="ft-btn-secondary flex-1 !py-2 !text-xs"
                >
                  Details
                </Link>
                <Link
                  to="/builder"
                  onClick={() => setSelectedFarmId(f._id)}
                  className="ft-btn-primary flex-1 !py-2 !text-xs"
                >
                  Open Builder
                </Link>
                <button
                  type="button"
                  onClick={() => deleteFarm(f._id)}
                  className="p-2 rounded border border-line dark:border-darkline text-danger hover:bg-[#FDEEEA]"
                  aria-label="Delete farm"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CreateFarmPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { setSelectedFarmId } = useUIStore();
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: '',
    location: '',
    district: 'Rajkot',
    state: 'Gujarat',
    totalArea: 10,
    areaUnit: 'acre' as 'acre' | 'hectare' | 'bigha',
    bighaToAcre: 0.4,
    soilType: 'black_cotton',
    irrigationMethod: 'drip',
    waterTankCapacityLiters: 50000,
    lat: 22.3039,
    lng: 70.8022,
  });

  const computedAcres =
    form.areaUnit === 'bigha'
      ? form.totalArea * form.bighaToAcre
      : form.areaUnit === 'hectare'
        ? form.totalArea * 2.47105
        : form.totalArea;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await api.post('/farms', {
        name: form.name,
        location: form.location,
        district: form.district,
        state: form.state,
        totalArea: Number(form.totalArea),
        areaUnit: form.areaUnit,
        bighaToAcre: Number(form.bighaToAcre),
        soilType: form.soilType,
        irrigationMethod: form.irrigationMethod,
        waterTankCapacityLiters: Number(form.waterTankCapacityLiters),
        coordinates: { lat: Number(form.lat), lng: Number(form.lng) },
      });
      setSelectedFarmId(res.data.data._id);
      void qc.invalidateQueries({ queryKey: ['farms'] });
      navigate(`/farms/${res.data.data._id}`);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Create Digital Farm Twin" description="Configure boundaries, local bigha conversion, soil profile, and water storage." />
      {error && <InlineBanner tone="danger">{error}</InlineBanner>}
      <form onSubmit={submit} className="ft-panel p-6 space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="ft-label">Farm Name</label>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="ft-input" placeholder="e.g., Gir Somnath Twin" />
          </div>
          <div>
            <label className="ft-label">Location</label>
            <input required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="ft-input" placeholder="e.g., Veraval Road" />
          </div>
          <div>
            <label className="ft-label">District</label>
            <input value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} className="ft-input" />
          </div>
          <div>
            <label className="ft-label">State</label>
            <input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="ft-input" />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 pt-3 border-t border-line dark:border-darkline">
          <div>
            <label className="ft-label">Total Land Size</label>
            <input type="number" step="0.1" min="0.1" required value={form.totalArea} onChange={(e) => setForm({ ...form, totalArea: Number(e.target.value) })} className="ft-input font-mono-num" />
          </div>
          <div>
            <label className="ft-label">Unit</label>
            <select value={form.areaUnit} onChange={(e) => setForm({ ...form, areaUnit: e.target.value as 'acre' | 'hectare' | 'bigha' })} className="ft-input">
              <option value="acre">Acres</option>
              <option value="hectare">Hectares</option>
              <option value="bigha">Bigha (Gujarat)</option>
            </select>
          </div>
          <div>
            <label className="ft-label">1 Bigha = ? Acres</label>
            <input type="number" step="0.01" min="0.1" max="2" value={form.bighaToAcre} onChange={(e) => setForm({ ...form, bighaToAcre: Number(e.target.value) })} className="ft-input font-mono-num" />
          </div>
        </div>
        <InlineBanner tone="info">
          Normalized area stored for agronomic calculations: <strong className="font-mono-num">{computedAcres.toFixed(2)} acres</strong>.
        </InlineBanner>

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="ft-label">Soil Type</label>
            <select value={form.soilType} onChange={(e) => setForm({ ...form, soilType: e.target.value })} className="ft-input">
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
            <label className="ft-label">Irrigation Method</label>
            <select value={form.irrigationMethod} onChange={(e) => setForm({ ...form, irrigationMethod: e.target.value })} className="ft-input">
              <option value="drip">Drip (90% eff.)</option>
              <option value="sprinkler">Sprinkler (75% eff.)</option>
              <option value="manual">Manual (65% eff.)</option>
              <option value="flood">Flood (50% eff.)</option>
            </select>
          </div>
          <div>
            <label className="ft-label">Water Tank (Liters)</label>
            <input type="number" step="1000" min="1000" value={form.waterTankCapacityLiters} onChange={(e) => setForm({ ...form, waterTankCapacityLiters: Number(e.target.value) })} className="ft-input font-mono-num" />
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Link to="/farms" className="ft-btn-secondary">Cancel</Link>
          <button type="submit" className="ft-btn-primary">Create Digital Twin</button>
        </div>
      </form>
    </div>
  );
}

export function FarmDetailsPage() {
  const { farmId } = useParams();
  const qc = useQueryClient();
  const user = useAuthStore((st) => st.user);
  const { data, isLoading } = useQuery({
    queryKey: ['farm-detail', farmId],
    queryFn: async () => (await api.get(`/farms/${farmId}`)).data.data,
    enabled: Boolean(farmId),
  });

  if (isLoading) return <LoadingScreen />;
  if (!data) return <EmptyState title="Farm not found" description="Select a farm from My Farms." />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.name}
        description={`${data.location}, ${data.state} · ${convertAreaDisplay(data.areaInAcres, data.areaUnit, data.bighaToAcre)} · ${titleCase(data.soilType)}`}
        badge={<SimulatedBadge />}
        actions={
          <>
            <button type="button" className="ft-btn-secondary" onClick={async () => {
              await api.post(`/farms/${farmId}/refill-tank`);
              void qc.invalidateQueries({ queryKey: ['farm-detail', farmId] });
            }}><Droplets className="w-4 h-4" /> Refill Tank</button>
            <Link to="/builder" className="ft-btn-primary">Open Digital Builder</Link>
            <Link to="/what-if" className="ft-btn-accent">Run What-If Scenario</Link>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Area (Acres)" value={data.areaInAcres} decimals={2} tone="forest" />
        <StatCard label="Water Tank" value={data.currentTankLevelPercent} suffix="%" tone="water" icon={<Droplets className="w-4 h-4" />} sublabel={`${data.waterTankCapacityLiters.toLocaleString('en-IN')} L capacity`} />
        <StatCard label="Active Plots" value={data.plots?.length ?? 0} tone="forest" />
        <StatCard label="Expenses (INR)" value={formatInr(data.totalExpensesInr ?? 0)} tone="amber" />
      </div>

      {(data.ownerId === user?.id || user?.role === 'admin') && <SharingPanel farmId={data._id} />}

      <div className="ft-panel p-5">
        <h3 className="text-base font-semibold mb-3">Registered Plots</h3>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data.plots ?? []).map((p: BuilderPlot) => (
            <div key={p._id} className="p-4 rounded-md border border-line dark:border-darkline bg-sand/40 dark:bg-darkbg space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold">{p.name}</div>
                <StatusBadge status={p.healthStatus} />
              </div>
              <div className="text-sm text-forest dark:text-lime font-medium">{p.cropName} · {p.areaInAcres} ac</div>
              <div className="grid grid-cols-3 gap-2 pt-2 text-xs font-mono-num">
                <div><div className="text-muted">Growth</div>{p.growthPercent.toFixed(1)}%</div>
                <div><div className="text-muted">Moisture</div>{p.soilMoisture}%</div>
                <div><div className="text-muted">Est. Yield</div>{p.estimatedYieldKg} kg</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SharingPanel({ farmId }: { farmId: string }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState('comment');
  const { data: shares = [] } = useQuery({
    queryKey: ['shares', farmId],
    queryFn: async () => (await api.get(`/farms/${farmId}/shares`)).data.data as Array<{ userId: string; name: string; email: string; role: string; permission: string }>,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['shares', farmId] });
  return (
    <Panel title="Sharing" subtitle="Invite an agricultural expert or collaborator. They need a FarmTwin account.">
      <form className="flex flex-wrap gap-2" onSubmit={async (e) => {
        e.preventDefault();
        await api.post(`/farms/${farmId}/shares`, { email, permission });
        setEmail('');
        void reload();
      }}>
        <input type="email" required aria-label="Email to share with" placeholder="expert@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="ft-input !w-64" />
        <select aria-label="Permission" value={permission} onChange={(e) => setPermission(e.target.value)} className="ft-input !w-auto">
          <option value="view">Can view</option>
          <option value="comment">Can view and advise</option>
          <option value="edit">Can edit</option>
        </select>
        <button type="submit" className="ft-btn-primary">Share</button>
      </form>
      <ul className="mt-3 divide-y divide-line dark:divide-darkline">
        {shares.map((sh) => (
          <li key={sh.userId} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>{sh.name} <span className="text-muted text-xs">{sh.email} · {sh.permission}</span></span>
            <button type="button" className="text-xs text-danger underline" onClick={async () => { await api.delete(`/farms/${farmId}/shares/${sh.userId}`); void reload(); }}>Revoke</button>
          </li>
        ))}
        {shares.length === 0 && <li className="py-2 text-xs text-muted">Only you can see this farm.</li>}
      </ul>
    </Panel>
  );
}
