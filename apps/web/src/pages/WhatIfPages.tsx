import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Copy, FlaskConical, Save, Trash2 } from 'lucide-react';
import type { IrrigationMethod, ScenarioComparisonResult, WhatIfParameters } from '@farmtwin/shared-types';
import { api } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import {
  EmptyState,
  InlineBanner,
  LoadingScreen,
  PageHeader,
  SimulatedBadge,
  StatCard,
} from '../components/UI';
import { ScenarioVisual } from '../components/ScenarioFields';
import { formatDateShort, formatInr } from '../utils/format';

export function YieldEstimationPage() {
  const { selectedFarmId } = useUIStore();
  const { data, isLoading } = useQuery({
    queryKey: ['yield-estimates', selectedFarmId],
    queryFn: async () => (await api.get(`/yield-estimates?farmId=${selectedFarmId}`)).data.data,
    enabled: Boolean(selectedFarmId),
  });

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to compute explainable yield estimates." />;
  if (isLoading) return <LoadingScreen />;

  const estimates = data?.estimates ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Explainable Yield Estimation"
        description="Configurable mathematical suitability model (Baseline × Area × Environmental Factor) with transparent assumptions."
        badge={<SimulatedBadge label="Heuristic Model v1.0" />}
      />

      <InlineBanner tone="warning">
        These estimates use a deterministic mathematical model — not scientifically validated ML predictions. Swap in calibrated TensorFlow.js models via YieldModelAdapter as field data grows.
      </InlineBanner>

      <div className="space-y-5">
        {estimates.map((est: {
          plotId: string;
          plotName: string;
          cropName: string;
          areaAcres: number;
          baselineYieldKgPerAcre: number;
          adjustmentFactor: number;
          worstCaseYieldKg: number;
          expectedYieldKg: number;
          bestCaseYieldKg: number;
          yieldPerAcreKg: number;
          factors: Array<{ factor: string; score: number; impactPercent: number; explanation: string }>;
          assumptions: string[];
        }) => (
          <div key={est.plotId} className="ft-panel p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line dark:border-darkline pb-3">
              <div>
                <h3 className="text-lg font-bold">{est.plotName} — {est.cropName}</h3>
                <p className="text-xs text-muted">{est.areaAcres} acres · Baseline {est.baselineYieldKgPerAcre} kg/ac · Factor ×{est.adjustmentFactor}</p>
              </div>
              <div className="flex gap-5 font-mono-num text-right">
                <div><div className="text-[10px] uppercase text-muted">Worst Case</div><div className="text-sm font-semibold text-danger">{est.worstCaseYieldKg.toLocaleString('en-IN')} kg</div></div>
                <div><div className="text-[10px] uppercase text-muted">Expected</div><div className="text-lg font-bold text-forest dark:text-lime">{est.expectedYieldKg.toLocaleString('en-IN')} kg</div></div>
                <div><div className="text-[10px] uppercase text-muted">Best Case</div><div className="text-sm font-semibold text-olive">{est.bestCaseYieldKg.toLocaleString('en-IN')} kg</div></div>
              </div>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
              {est.factors.map((f) => (
                <div key={f.factor} className="p-3 rounded border border-line dark:border-darkline bg-sand/40 dark:bg-darkbg text-xs">
                  <div className="flex items-center justify-between font-semibold mb-1">
                    <span>{f.factor}</span>
                    <span className={`font-mono-num ${f.impactPercent >= 0 ? 'text-forest dark:text-lime' : 'text-danger'}`}>
                      {f.impactPercent >= 0 ? `+${f.impactPercent}%` : `${f.impactPercent}%`}
                    </span>
                  </div>
                  <p className="text-muted leading-relaxed">{f.explanation}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WhatIfLabPage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const [scenarioName, setScenarioName] = useState('Drought -30% + Drip Upgrade');
  const [savedNotice, setSavedNotice] = useState('');
  const [params, setParams] = useState<WhatIfParameters>({
    rainfallChangePercent: -30,
    temperatureDeltaC: 3.5,
    irrigationChangePercent: -15,
    cropOverride: '',
    irrigationMethodOverride: 'drip',
    fertilizerCostChangePercent: 10,
    sellingPriceChangePercent: 0,
    droughtDays: 12,
    humidityDeltaPercent: -10,
  });
  const [comparison, setComparison] = useState<ScenarioComparisonResult | null>(null);

  const { data: crops = [] } = useQuery({
    queryKey: ['crops'],
    queryFn: async () => (await api.get('/crops')).data.data as Array<{ name: string; color?: string }>,
  });

  useEffect(() => {
    if (!selectedFarmId) return;
    const t = setTimeout(async () => {
      try {
        const res = await api.post('/scenarios/preview', {
          farmId: selectedFarmId,
          parameters: {
            ...params,
            cropOverride: params.cropOverride || undefined,
          },
        });
        setComparison(res.data.data);
      } catch {
        // ignore transient error
      }
    }, 180);
    return () => clearTimeout(t);
  }, [selectedFarmId, params]);

  const handleSave = async () => {
    if (!selectedFarmId || !scenarioName.trim()) return;
    await api.post('/scenarios', {
      farmId: selectedFarmId,
      name: scenarioName.trim(),
      parameters: { ...params, cropOverride: params.cropOverride || undefined },
    });
    setSavedNotice('Scenario saved to Scenario Compare.');
    setTimeout(() => setSavedNotice(''), 3000);
    void qc.invalidateQueries({ queryKey: ['scenarios', selectedFarmId] });
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to launch the What-If Simulation Lab." />;

  const chartData = comparison
    ? [
        {
          metric: 'Yield (kg)',
          Baseline: comparison.baseline.estimatedYieldKg,
          Modified: comparison.modified.estimatedYieldKg,
        },
        {
          metric: 'Water (kL)',
          Baseline: Math.round(comparison.baseline.waterConsumptionLiters / 1000),
          Modified: Math.round(comparison.modified.waterConsumptionLiters / 1000),
        },
        {
          metric: 'Profit (₹k)',
          Baseline: Math.round(comparison.baseline.estimatedProfitInr / 1000),
          Modified: Math.round(comparison.modified.estimatedProfitInr / 1000),
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="What-If Farming Simulation Lab"
        description="Stress-test droughts, heatwaves, crop switches, and drip upgrades in an isolated sandbox without altering your live farm."
        badge={<SimulatedBadge label="Isolated Sandbox" />}
        actions={
          <div className="flex items-center gap-2">
            <input value={scenarioName} onChange={(e) => setScenarioName(e.target.value)} className="ft-input !w-56" placeholder="Scenario name..." />
            <button type="button" onClick={handleSave} className="ft-btn-accent">
              <Save className="w-4 h-4" /> Save Scenario
            </button>
          </div>
        }
      />

      {savedNotice && <InlineBanner tone="success">{savedNotice}</InlineBanner>}

      <div className="grid lg:grid-cols-12 gap-5">
        {/* Controls Column */}
        <div className="lg:col-span-4 ft-panel p-5 space-y-5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FlaskConical className="w-4 h-4 text-forest dark:text-lime" /> Simulation Controls
          </div>

          <div className="space-y-4 text-xs">
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Rainfall Change</span><span className="font-mono-num">{params.rainfallChangePercent}%</span></div>
              <input type="range" min="-70" max="70" value={params.rainfallChangePercent} onChange={(e) => setParams({ ...params, rainfallChangePercent: Number(e.target.value) })} className="w-full accent-water" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Temperature Shift</span><span className="font-mono-num">{params.temperatureDeltaC >= 0 ? `+${params.temperatureDeltaC}` : params.temperatureDeltaC}°C</span></div>
              <input type="range" min="-4" max="8" step="0.5" value={params.temperatureDeltaC} onChange={(e) => setParams({ ...params, temperatureDeltaC: Number(e.target.value) })} className="w-full accent-amber" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Irrigation Adjustment</span><span className="font-mono-num">{params.irrigationChangePercent}%</span></div>
              <input type="range" min="-50" max="50" value={params.irrigationChangePercent} onChange={(e) => setParams({ ...params, irrigationChangePercent: Number(e.target.value) })} className="w-full accent-water" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Humidity Change</span><span className="font-mono-num">{params.humidityDeltaPercent}%</span></div>
              <input type="range" aria-label="Humidity change" min="-30" max="30" value={params.humidityDeltaPercent} onChange={(e) => setParams({ ...params, humidityDeltaPercent: Number(e.target.value) })} className="w-full accent-water" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Drought Streak</span><span className="font-mono-num">{params.droughtDays} days</span></div>
              <input type="range" min="0" max="40" value={params.droughtDays} onChange={(e) => setParams({ ...params, droughtDays: Number(e.target.value) })} className="w-full accent-danger" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Fertilizer Cost Change</span><span className="font-mono-num">{params.fertilizerCostChangePercent}%</span></div>
              <input type="range" min="-30" max="80" value={params.fertilizerCostChangePercent} onChange={(e) => setParams({ ...params, fertilizerCostChangePercent: Number(e.target.value) })} className="w-full accent-forest" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="font-medium">Selling Price Change</span><span className="font-mono-num">{params.sellingPriceChangePercent}%</span></div>
              <input type="range" min="-50" max="60" value={params.sellingPriceChangePercent} onChange={(e) => setParams({ ...params, sellingPriceChangePercent: Number(e.target.value) })} className="w-full accent-forest" />
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-line dark:border-darkline">
              <div>
                <label className="ft-label">Switch Crop</label>
                <select value={params.cropOverride} onChange={(e) => setParams({ ...params, cropOverride: e.target.value })} className="ft-input">
                  <option value="">Keep Baseline</option>
                  {crops.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="ft-label">Irrigation Method</label>
                <select value={params.irrigationMethodOverride ?? ''} onChange={(e) => setParams({ ...params, irrigationMethodOverride: (e.target.value || undefined) as IrrigationMethod | undefined })} className="ft-input">
                  <option value="drip">Drip</option>
                  <option value="sprinkler">Sprinkler</option>
                  <option value="manual">Manual</option>
                  <option value="flood">Flood</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Comparison Output Column */}
        <div className="lg:col-span-8 space-y-5">
          {comparison ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <StatCard label="Yield Delta" value={comparison.deltas.yieldDeltaPercent} decimals={1} suffix="%" tone={comparison.deltas.yieldDeltaKg >= 0 ? 'forest' : 'danger'} sublabel={`${comparison.modified.estimatedYieldKg.toLocaleString('en-IN')} kg`} />
                <StatCard label="Water Delta" value={comparison.deltas.waterDeltaPercent} decimals={1} suffix="%" tone={comparison.deltas.waterDeltaPercent <= 0 ? 'water' : 'amber'} sublabel={`${Math.round(comparison.modified.waterConsumptionLiters / 1000).toLocaleString('en-IN')} kL`} />
                <StatCard label="Profit Delta" value={comparison.deltas.profitDeltaInr} prefix="₹" tone={comparison.deltas.profitDeltaInr >= 0 ? 'forest' : 'danger'} sublabel={`Modified ${formatInr(comparison.modified.estimatedProfitInr)}`} />
                <StatCard label="Sustainability" value={comparison.modified.sustainabilityScore} suffix="/100" tone="forest" sublabel={`Δ ${comparison.deltas.sustainabilityDelta >= 0 ? '+' : ''}${comparison.deltas.sustainabilityDelta} pts`} />
              </div>

              <ScenarioVisual comparison={comparison} params={params} crops={crops} />

              <div className="ft-panel p-5">
                <h3 className="text-sm font-semibold mb-3">Baseline vs. Modified Scenario</h3>
                <div className="grid sm:grid-cols-3 gap-3">
                  {chartData.map((row) => (
                    <div key={row.metric}>
                      <div className="text-xs text-muted text-center">{row.metric}</div>
                      <div className="h-[220px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={[row]}>
                            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                            <XAxis dataKey="metric" hide />
                            <YAxis width={44} tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Legend />
                            <Bar dataKey="Baseline" fill="#738A52" radius={[3, 3, 0, 0]} />
                            <Bar dataKey="Modified" fill="#183D2B" radius={[3, 3, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="ft-panel p-5 space-y-2">
                <h3 className="text-sm font-semibold">Scenario Insights</h3>
                <ul className="space-y-1.5 text-sm text-muted list-disc pl-5">
                  {comparison.insights.map((ins) => <li key={ins}>{ins}</li>)}
                </ul>
              </div>
            </>
          ) : (
            <LoadingScreen label="Computing isolated scenario..." />
          )}
        </div>
      </div>
    </div>
  );
}

export function ScenarioComparePage() {
  const { selectedFarmId } = useUIStore();
  const qc = useQueryClient();
  const { data: scenarios = [], isLoading } = useQuery({
    queryKey: ['scenarios', selectedFarmId],
    queryFn: async () => (await api.get(`/scenarios?farmId=${selectedFarmId}`)).data.data,
    enabled: Boolean(selectedFarmId),
  });

  const duplicate = async (id: string) => {
    await api.post(`/scenarios/${id}/duplicate`);
    void qc.invalidateQueries({ queryKey: ['scenarios', selectedFarmId] });
  };

  const rename = async (id: string, current: string) => {
    const name = prompt('Rename scenario', current)?.trim();
    if (!name || name === current) return;
    await api.patch(`/scenarios/${id}`, { name });
    void qc.invalidateQueries({ queryKey: ['scenarios', selectedFarmId] });
  };

  const remove = async (id: string) => {
    await api.delete(`/scenarios/${id}`);
    void qc.invalidateQueries({ queryKey: ['scenarios', selectedFarmId] });
  };

  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm to compare saved scenarios." />;
  if (isLoading) return <LoadingScreen />;

  return (
    <div className="space-y-6">
      <PageHeader title="Saved Scenario Comparison" description="Rename, duplicate, delete, and review saved What-If simulations side by side." />
      {scenarios.length > 1 && (
        <div className="ft-panel p-5">
          <h3 className="text-sm font-semibold mb-3">Change from baseline, all saved scenarios (%)</h3>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={scenarios.filter((s: { comparison?: ScenarioComparisonResult }) => s.comparison).map((s: { name: string; comparison: ScenarioComparisonResult }) => ({ name: s.name, Yield: s.comparison.deltas.yieldDeltaPercent, Water: s.comparison.deltas.waterDeltaPercent }))}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="name" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 10 }} /><Tooltip /><Legend />
                <Bar dataKey="Yield" fill="#738A52" /><Bar dataKey="Water" fill="#4C9ED9" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      {scenarios.length === 0 ? (
        <EmptyState title="No saved scenarios" description="Run a test in the What-If Lab and save it to compare here." />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {scenarios.map((s: { _id: string; name: string; description?: string; createdAt: string; comparison?: ScenarioComparisonResult }) => (
            <div key={s._id} className="ft-panel p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-bold text-base">{s.name}</h3>
                  <div className="text-xs text-muted">{formatDateShort(s.createdAt)} · {s.comparison?.modified.cropName} ({s.comparison?.modified.irrigationMethod})</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => rename(s._id, s.name)} className="px-2 py-1 text-xs rounded border border-line">Rename</button>
                  <button type="button" onClick={() => duplicate(s._id)} className="p-1.5 rounded border border-line hover:bg-sand" title="Duplicate">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => remove(s._id)} className="p-1.5 rounded border border-line text-danger hover:bg-[#FDEEEA]" title="Delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {s.comparison && (
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-line dark:border-darkline text-xs font-mono-num">
                  <div>
                    <div className="text-muted">Yield Δ</div>
                    <div className={s.comparison.deltas.yieldDeltaPercent >= 0 ? 'text-forest dark:text-lime font-semibold' : 'text-danger font-semibold'}>
                      {s.comparison.deltas.yieldDeltaPercent}%
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">Water Δ</div>
                    <div className="text-water font-semibold">{s.comparison.deltas.waterDeltaPercent}%</div>
                  </div>
                  <div>
                    <div className="text-muted">Profit Δ</div>
                    <div className={s.comparison.deltas.profitDeltaInr >= 0 ? 'text-forest dark:text-lime font-semibold' : 'text-danger font-semibold'}>
                      {formatInr(s.comparison.deltas.profitDeltaInr)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
