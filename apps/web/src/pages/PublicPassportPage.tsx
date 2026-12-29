import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { BrandMark, InlineBanner, LoadingScreen, Panel } from '../components/UI';
import { Table } from '../features/shared';
import type { Row } from '../features/Records';
import { formatNumber, titleCase } from '../utils/format';

const day = (v: string) => new Date(v).toLocaleDateString('en-IN');

export function PublicPassportPage() {
  const { token } = useParams();
  const { data, error, isLoading } = useQuery({ queryKey: ['public-passport', token], queryFn: async () => (await api.get(`/public/passports/${token}`)).data.data as Row, retry: false });
  if (isLoading) return <LoadingScreen />;
  if (error || !data) return <main className="max-w-xl mx-auto p-6"><InlineBanner tone="warning">This passport link is not available. It may have expired or been revoked.</InlineBanner></main>;
  const d = data.data;
  return (
    <main className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <BrandMark />
      <h1 className="text-2xl font-bold">{data.title}</h1>
      <p className="text-sm text-muted">{d.farm.name} · {[d.farm.district, d.farm.state].filter(Boolean).join(', ')} · {d.farm.areaAcres} acres · sealed {day(data.createdAt)}</p>
      <InlineBanner tone={data.verified ? 'info' : 'warning'}>{data.verified ? 'Integrity check passed: the record matches what was sealed.' : 'Integrity check failed: this record was changed after it was sealed.'} {d.statement}</InlineBanner>
      <Panel title="Crop history"><Table head={['Sown', 'Crop', 'Season', 'Status']} rows={d.cropHistory.map((c: Row) => [day(c.sown), c.cropName, titleCase(c.season), titleCase(c.status)])} /></Panel>
      <Panel title="Soil tests"><Table head={['Date', 'Source', 'pH', 'N', 'P', 'K']} rows={d.soilTests.map((s: Row) => [day(s.date), titleCase(s.source), s.ph ?? '—', s.nitrogen ?? '—', s.phosphorus ?? '—', s.potassium ?? '—'])} /></Panel>
      <Panel title="Water and inputs"><p className="text-sm">{d.irrigation.events} irrigation events, {formatNumber(d.irrigation.liters)} L</p><Table head={['Input', 'Used']} rows={d.inputsUsed.map((i: Row) => [i.name, `${i.quantity} ${i.unit}`])} /></Panel>
      <Panel title="Harvest, storage and transport"><Table head={['Date', 'Crop', 'Yield kg', 'Storage', 'Transport']} rows={d.harvests.map((h: Row) => [day(h.date), h.cropName, formatNumber(h.yieldKg), h.storage ?? '—', h.transport ?? '—'])} /></Panel>
      <p className="text-xs text-muted">Sustainability estimate: {formatNumber(d.sustainability.estimatedKgCo2e)} kg CO₂e from {d.sustainability.records} records.</p>
      <p className="text-[11px] font-mono break-all text-muted">Digest {data.digest}</p>
    </main>
  );
}
