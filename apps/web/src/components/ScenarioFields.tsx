import { CloudRain, Sun } from 'lucide-react';
import type { ScenarioComparisonResult, ScenarioResultSummary, WhatIfParameters } from '@farmtwin/shared-types';
import { CropArt } from './CropArt';
import { Panel } from './UI';
import { formatInr, titleCase } from '../utils/format';

/** One schematic field per scenario: plant size follows yield, soil colour follows stress. */
function Field({ title, result, maxYield, rain, hot, color }: {
  title: string; result: ScenarioResultSummary; maxYield: number; rain: number; hot: boolean; color?: string;
}) {
  const vigour = maxYield ? (result.estimatedYieldKg / maxYield) * 100 : 0;
  const soil = result.cropStressScore > 60 ? '#B58E5C' : result.cropStressScore > 30 ? '#8A7152' : '#5F5040';
  return (
    <figure className="rounded-md overflow-hidden border border-line dark:border-darkline">
      <figcaption className="flex items-center justify-between px-3 py-2 text-xs font-medium">
        <span>{title}: {result.cropName} · {titleCase(result.irrigationMethod)}</span>
        <span className="flex gap-1">{hot && <Sun className="w-4 h-4 text-amber" aria-label="Hotter" />}{rain > 0 && <CloudRain className="w-4 h-4 text-water" aria-label="More rain" />}</span>
      </figcaption>
      <div className="grid grid-cols-6 gap-1 p-2 transition-colors duration-700" style={{ background: soil }}>
        {Array.from({ length: 18 }, (_, i) => (
          <div key={i} className="flex justify-center transition-transform duration-700" style={{ transform: `scale(${0.45 + vigour * 0.0055})` }}>
            <CropArt name={result.cropName} color={color} size={34} />
          </div>
        ))}
      </div>
      <div className="px-3 py-1.5 text-[11px] text-muted font-mono-num">Stress {result.cropStressScore.toFixed(0)}/100 · {result.estimatedYieldKg.toLocaleString('en-IN')} kg</div>
    </figure>
  );
}

export function ScenarioVisual({ comparison, params, crops }: {
  comparison: ScenarioComparisonResult; params: WhatIfParameters; crops: Array<{ name: string; color?: string }>;
}) {
  const { baseline, modified } = comparison;
  const max = Math.max(baseline.estimatedYieldKg, modified.estimatedYieldKg);
  const colorOf = (name: string) => crops.find((c) => c.name === name)?.color;
  const rows: Array<[string, (r: ScenarioResultSummary) => string]> = [
    ['Growth', (r) => `${r.growthProgressPercent.toFixed(1)}%`],
    ['Yield', (r) => `${r.estimatedYieldKg.toLocaleString('en-IN')} kg`],
    ['Water', (r) => `${Math.round(r.waterConsumptionLiters / 1000).toLocaleString('en-IN')} kL`],
    ['Expenses', (r) => formatInr(r.totalExpensesInr)],
    ['Revenue', (r) => formatInr(r.estimatedRevenueInr)],
    ['Profit', (r) => formatInr(r.estimatedProfitInr)],
    ['Crop stress (lower is better)', (r) => `${r.cropStressScore.toFixed(0)}/100`],
    ['Sustainability', (r) => `${r.sustainabilityScore}/100`],
  ];
  return (
    <>
      <Panel title="Field side by side" subtitle="Schematic: bigger plants mean higher estimated yield, paler soil means more crop stress.">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field title="Baseline" result={baseline} maxYield={max} rain={0} hot={false} color={colorOf(baseline.cropName)} />
          <Field title="Scenario" result={modified} maxYield={max} rain={params.rainfallChangePercent} hot={params.temperatureDeltaC > 0} color={colorOf(modified.cropName)} />
        </div>
      </Panel>
      <Panel title="All indicators">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] font-mono uppercase text-muted"><th className="py-1">Indicator</th><th>Baseline</th><th>Scenario</th></tr></thead>
          <tbody className="divide-y divide-line dark:divide-darkline">
            {rows.map(([label, get]) => <tr key={label}><td className="py-1.5">{label}</td><td className="font-mono-num">{get(baseline)}</td><td className="font-mono-num font-semibold">{get(modified)}</td></tr>)}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
