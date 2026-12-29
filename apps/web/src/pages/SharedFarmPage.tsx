import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { BrandMark, InlineBanner, LoadingScreen, Panel } from '../components/UI';
import { Table } from '../features/shared';
import type { Row } from '../features/Records';
import { formatNumber, titleCase } from '../utils/format';

export function SharedFarmPage() {
  const { token } = useParams();
  const { data, error, isLoading } = useQuery({ queryKey: ['shared-farm', token], queryFn: async () => (await api.get(`/public/shares/${token}`)).data.data as Row, retry: false });
  if (isLoading) return <LoadingScreen />;
  if (error || !data) return <main className="max-w-xl mx-auto p-6"><InlineBanner tone="warning">This link is not available. It may have expired or been revoked.</InlineBanner></main>;
  return (
    <main className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <BrandMark />
      <h1 className="text-2xl font-bold">{data.farm.name}</h1>
      <p className="text-sm text-muted">{data.farm.state} · read-only view “{data.label}” · expires {new Date(data.expiresAt).toLocaleDateString('en-IN')}</p>
      <InlineBanner tone="info">Conditions and yields come from a simulation, not from field measurements.</InlineBanner>
      <Panel title="Plots"><Table head={['Plot', 'Crop', 'Acres', 'Growth', 'Moisture', 'Health', 'Est. yield kg']} rows={data.plots.map((p: Row) => [p.name, p.cropName, p.areaAcres, `${Math.round(p.growthPercent)}%`, `${Math.round(p.soilMoisture)}%`, titleCase(p.health), formatNumber(p.estimatedYieldKg)])} /></Panel>
      {data.scenarios.length > 0 && <Panel title="Shared scenario comparisons"><Table head={['Scenario', 'Type', 'Baseline kg', 'Scenario kg']} rows={data.scenarios.map((s: Row) => [s.name, titleCase(s.type), formatNumber(s.baselineYieldKg), formatNumber(s.scenarioYieldKg)])} /></Panel>}
    </main>
  );
}
