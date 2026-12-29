import { useEffect, useState, type ReactNode } from 'react';
import { CartesianGrid, Line, LineChart, Legend, Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Pause, Play, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { useFarm } from '../hooks/useFarm';
import { Panel } from '../components/UI';
import { cn } from '../utils/format';
import { RecordForm, useAction, useRecords, type Field, type Row } from './Records';

export const usePlots = (farmId: string) => ((useFarm(farmId).data?.plots ?? []) as Row[]);
export const usePlotOptions = (farmId: string) => usePlots(farmId).map((p) => ({ value: p._id as string, label: `${p.name} — ${p.cropName}` }));

const COLORS = ['#183D2B', '#E6A23C', '#4C9ED9', '#738A52', '#D9534F'];

export function Chart({ data, x, series, bar = false, height = 240 }: { data: unknown[]; x: string; series: Array<[key: string, label: string]>; bar?: boolean; height?: number }) {
  const Root = bar ? BarChart : LineChart;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <Root data={data as Row[]}>
          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
          <XAxis dataKey={x} tick={{ fontSize: 11 }} />
          <YAxis width={64} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend />
          {series.map(([key, label], i) => bar
            ? <Bar key={key} dataKey={key} name={label} fill={COLORS[i % COLORS.length]} />
            : <Line key={key} dataKey={key} name={label} stroke={COLORS[i % COLORS.length]} dot={false} strokeWidth={2} isAnimationActive={false} />)}
        </Root>
      </ResponsiveContainer>
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">{head.map((h) => <th key={h} className="py-2 pr-3">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line dark:divide-darkline">
          {rows.map((r, i) => <tr key={i} className="align-top">{r.map((c, j) => <td key={j} className="py-2 pr-3">{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** Frame counter for replaying a simulation. */
export function usePlayback(length: number, ms = 350) {
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { setFrame(0); setPlaying(false); }, [length]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setFrame((f) => {
      if (f >= length - 1) { setPlaying(false); return f; }
      return f + 1;
    }), ms);
    return () => clearInterval(timer);
  }, [playing, length, ms]);
  return { frame: Math.min(frame, Math.max(0, length - 1)), setFrame, playing, toggle: () => { if (frame >= length - 1) setFrame(0); setPlaying((p) => !p); } };
}

export function PlaybackBar({ play, length, label }: { play: ReturnType<typeof usePlayback>; length: number; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <button type="button" className="ft-btn-secondary !p-2" aria-label={play.playing ? 'Pause' : 'Play'} onClick={play.toggle}>{play.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}</button>
      <input type="range" min={0} max={Math.max(0, length - 1)} value={play.frame} onChange={(e) => play.setFrame(Number(e.target.value))} aria-label="Timeline" className="flex-1 accent-forest" />
      <span className="font-mono-num text-xs w-24 text-right">{label}</span>
    </div>
  );
}

/** Form for a new scenario, chips for saved ones, and the selected result. */
export function Scenarios({ endpoint, farmId, fields, toBody, formTitle, submit = 'Run simulation', children, refetchWhile }: {
  endpoint: string;
  farmId: string;
  fields: Field[];
  toBody?: (values: Row) => Row;
  formTitle: string;
  submit?: string;
  children: (row: Row, rows: Row[]) => ReactNode;
  refetchWhile?: (row: Row) => boolean;
}) {
  const { data: rows = [], refetch } = useRecords<Row[]>(endpoint, farmId);
  const run = useAction();
  const [selected, setSelected] = useState<string | null>(null);
  const current = rows.find((r) => r._id === selected) ?? rows[0];
  const pending = Boolean(refetchWhile && rows.some(refetchWhile));
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void refetch(), 800);
    return () => clearInterval(timer);
  }, [pending, refetch]);

  return (
    <>
      <Panel title={formTitle}>
        <RecordForm fields={fields} submitLabel={submit}
          onSubmit={(v) => run(async () => {
            const res = await api.post(endpoint, { farmId, ...(toBody ? toBody(v) : v) });
            setSelected(res.data.data._id);
          })} />
      </Panel>
      {rows.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs text-muted">Saved:</span>
          {rows.map((r) => (
            <button key={r._id} type="button" aria-pressed={current?._id === r._id} onClick={() => setSelected(r._id)} className={cn(current?._id === r._id ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')}>{r.name}</button>
          ))}
          <button type="button" aria-label="Delete selected scenario" className="p-1 text-danger" onClick={() => confirm(`Delete "${current.name}"?`) && void run(() => api.delete(`${endpoint}/${current._id}`))}><Trash2 className="w-4 h-4" /></button>
        </div>
      )}
      {current && <div className="space-y-5" key={current._id}>{children(current, rows)}</div>}
    </>
  );
}
