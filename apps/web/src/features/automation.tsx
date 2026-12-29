import { useState } from 'react';
import {
  addEdge, Background, Controls, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node,
  Position,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { CONDITIONS, TRIGGERS, validateWorkflow, WORKFLOW_ACTIONS, type WorkflowNode } from '@farmtwin/simulation-engine';
import { InlineBanner, PageHeader, Panel, SimulatedBadge } from '../components/UI';
import { api } from '../services/api';
import { cn, titleCase } from '../utils/format';
import { FarmGate, Tag, useAction, useRecords, type Row } from './Records';
import { Table, usePlotOptions } from './shared';

const moment = (v?: string | null) => (v ? new Date(v).toLocaleString('en-IN') : 'Never');
const badge = <SimulatedBadge label="Virtual actions only" />;
const LEVEL = { info: 'muted', warning: 'warn', critical: 'bad' } as const;

/* ───────────── Approvals ───────────── */
function Approvals({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: rows = [] } = useRecords<Row[]>('/approvals', farmId);
  const decide = (id: string, decision: string) => void run(() => api.post(`/approvals/${id}/${decision}`), decision === 'approve' ? 'Approved.' : 'Rejected.');
  const pending = rows.filter((r) => r.status === 'pending');
  return (
    <div className="space-y-5">
      <PageHeader title="Approval Center" description="Proposed changes wait here. Nothing runs until you approve it." badge={badge} />
      <Panel title={`Waiting for you (${pending.length})`}>
        {pending.length === 0 && <p className="text-sm text-muted">No pending requests.</p>}
        <ul className="divide-y divide-line dark:divide-darkline">
          {pending.map((r) => (
            <li key={r._id} className="py-3 flex flex-wrap gap-3 justify-between">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm">{r.title} <Tag>{r.source}</Tag></div>
                <p className="text-xs text-muted">{r.reason}</p>
                <p className="text-xs font-mono mt-1">{titleCase(r.action.type)} {Object.entries(r.action.params ?? {}).filter(([k]) => k !== 'plotId').map(([k, v]) => `${k}=${v}`).join(' ')}</p>
              </div>
              <div className="flex gap-2 items-start">
                <button type="button" className="ft-btn-primary !py-1" onClick={() => decide(r._id, 'approve')}>Approve</button>
                <button type="button" className="ft-btn-secondary !py-1" onClick={() => decide(r._id, 'reject')}>Reject</button>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Decided">
        <Table head={['Request', 'Source', 'Status', 'Outcome', 'When']} rows={rows.filter((r) => r.status !== 'pending').map((r) => [r.title, r.source, <Tag tone={r.status === 'approved' ? 'good' : r.status === 'failed' ? 'bad' : 'muted'}>{r.status}</Tag>, r.result ?? '—', moment(r.decidedAt)])} />
      </Panel>
    </div>
  );
}
export const ApprovalsPage = () => <FarmGate>{(id) => <Approvals farmId={id} />}</FarmGate>;

/* ───────────── Agents ───────────── */
function Agents({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data } = useRecords<Row>('/agents', farmId);
  const [open, setOpen] = useState('');
  if (!data) return null;
  const save = (agent: string, body: Row) => void run(() => api.put(`/agents/${agent}`, { farmId, ...body }));
  const current = data.runs.find((r: Row) => r._id === open) ?? data.runs[0];
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Intelligence Agents" description="Rule-based agents that read your farm and explain what they suggest." badge={badge}
        actions={<button type="button" className="ft-btn-primary" onClick={() => void run(() => api.post('/agents/supervisor/run', { farmId }), 'Supervisor finished.')}>Run Farm Supervisor</button>} />
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.agents.map((a: Row) => (
          <Panel key={a.agent} title={a.label} subtitle={`Last run: ${moment(a.lastRunAt)}`}
            actions={<button type="button" className="ft-btn-secondary !py-1 !text-xs" aria-label={`Run ${a.label}`} onClick={() => void run(() => api.post(`/agents/${a.agent}/run`, { farmId }))}>Run</button>}>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-forest" checked={a.enabled} onChange={(e) => save(a.agent, { enabled: e.target.checked })} />Run on a schedule</label>
            <label className="flex items-center gap-2 text-xs mt-1"><input type="checkbox" className="accent-forest" checked={a.autoApproveSafe} onChange={(e) => save(a.agent, { autoApproveSafe: e.target.checked })} />Auto-add reminders and tasks</label>
            <label className="text-xs block mt-2">Every<select className="ft-input block !py-1" value={a.intervalMinutes} onChange={(e) => save(a.agent, { intervalMinutes: Number(e.target.value) })}><option value={15}>15 minutes</option><option value={60}>hour</option><option value={360}>6 hours</option><option value={1440}>day</option></select></label>
          </Panel>
        ))}
      </div>
      {current && (
        <Panel title="Decision history" actions={<select aria-label="Run" className="ft-input !w-auto !py-1" value={current._id} onChange={(e) => setOpen(e.target.value)}>{data.runs.map((r: Row) => <option key={r._id} value={r._id}>{titleCase(r.agent)} · {moment(r.createdAt)}</option>)}</select>}>
          <p className="text-sm font-semibold">{current.output?.summary ?? current.error} <Tag tone={current.status === 'succeeded' ? 'good' : 'bad'}>{current.status}</Tag> <span className="text-xs text-muted">{current.trigger}, {current.durationMs} ms</span></p>
          {current.output?.conflicts?.map((c: string) => <InlineBanner key={c} tone="warning">{c}</InlineBanner>)}
          <ul className="mt-2 space-y-2">{current.output?.findings.map((f: Row, i: number) => <li key={i} className="text-sm"><Tag tone={LEVEL[f.level as keyof typeof LEVEL]}>{f.level}</Tag> <strong>{f.title}</strong><p className="text-xs text-muted">{f.explanation}</p></li>)}</ul>
          <pre className="mt-3 text-[11px] text-muted whitespace-pre-wrap">{current.log.join('\n')}</pre>
        </Panel>
      )}
    </div>
  );
}
export const AgentsPage = () => <FarmGate>{(id) => <Agents farmId={id} />}</FarmGate>;

/* ───────────── Workflows ───────────── */
type Data = { kind: WorkflowNode['kind']; type: string; config: Record<string, string | number>; label: string };
type FlowNode = Node<Data>;

const TYPES = { trigger: TRIGGERS, condition: CONDITIONS, action: WORKFLOW_ACTIONS };
const CONFIG: Record<string, Array<{ key: string; label: string; options?: string[] | 'plots'; number?: boolean }>> = {
  soil_moisture_below: [{ key: 'value', label: 'Moisture %', number: true }], temperature_above: [{ key: 'value', label: '°C', number: true }],
  tank_below: [{ key: 'value', label: 'Tank %', number: true }], scheduled_time: [{ key: 'value', label: 'Hour (0–23)', number: true }],
  rainfall: [{ key: 'value', label: 'More than mm', number: true }], budget_exceeded: [{ key: 'value', label: 'Used % (default 100)', number: true }],
  crop_type: [{ key: 'value', label: 'Crop name' }], farm_plot: [{ key: 'value', label: 'Plot', options: 'plots' }],
  weather: [{ key: 'value', label: 'Weather', options: ['rain_expected', 'dry', 'hot'] }],
  sensor_value: [{ key: 'metric', label: 'Reading', options: ['moisture', 'temperature', 'tank'] }, { key: 'operator', label: 'Is', options: ['below', 'above'] }, { key: 'value', label: 'Value', number: true }],
  time_of_day: [{ key: 'from', label: 'From hour', number: true }, { key: 'to', label: 'To hour', number: true }],
  available_water: [{ key: 'value', label: 'At least litres', number: true }],
  notify: [{ key: 'title', label: 'Title' }, { key: 'message', label: 'Message' }],
  schedule_irrigation: [{ key: 'inHours', label: 'Delay hours', number: true }, { key: 'liters', label: 'Litres (empty = advised)', number: true }],
  create_task: [{ key: 'title', label: 'Task title' }, { key: 'dueInDays', label: 'Due in days', number: true }],
  generate_report: [{ key: 'reportType', label: 'Report', options: ['farm_health', 'soil_condition', 'crop_growth', 'irrigation', 'expenses', 'yield_estimation'] }],
  request_approval: [{ key: 'title', label: 'Title' }, { key: 'message', label: 'Question' }],
};

const tone = { trigger: '#C7F36B', condition: '#F5F2E9', action: '#E1E6DC' };
const toFlow = (n: WorkflowNode & { position?: { x: number; y: number } }, i: number): FlowNode => ({
  id: n.id, position: n.position ?? { x: i * 220, y: 60 }, sourcePosition: Position.Right, targetPosition: Position.Left,
  data: { kind: n.kind, type: n.type, config: n.config ?? {}, label: `${titleCase(n.kind)}: ${titleCase(n.type)}` },
  style: { background: tone[n.kind], color: '#17251D', border: '1px solid #183D2B', fontSize: 12 },
});
const node = (id: string, kind: WorkflowNode['kind'], type: string, config: Record<string, string | number> = {}) => ({ id, kind, type, config });

export const TEMPLATES: Array<{ name: string; nodes: WorkflowNode[]; edges: Array<{ from: string; to: string }> }> = [
  { name: 'Water a dry plot', nodes: [node('t', 'trigger', 'soil_moisture_below', { value: 35 }), node('c', 'condition', 'weather', { value: 'dry' }), node('a', 'action', 'schedule_irrigation', { inHours: 1 })], edges: [{ from: 't', to: 'c' }, { from: 'c', to: 'a' }] },
  { name: 'Low tank warning', nodes: [node('t', 'trigger', 'tank_below', { value: 20 }), node('a', 'action', 'notify', { title: 'Tank is low', message: 'Refill before the next irrigation.' })], edges: [{ from: 't', to: 'a' }] },
  { name: 'Pause before rain', nodes: [node('t', 'trigger', 'rainfall', { value: 2 }), node('a', 'action', 'pause_irrigation')], edges: [{ from: 't', to: 'a' }] },
  { name: 'Ask before reporting over budget', nodes: [node('t', 'trigger', 'budget_exceeded', { value: 100 }), node('a', 'action', 'request_approval', { title: 'Budget exceeded', message: 'Acknowledge and review spending?' })], edges: [{ from: 't', to: 'a' }] },
];

function Editor({ farmId, flow, template, onSaved }: { farmId: string; flow: Row | null; template: Row | null; onSaved: (id: string) => void }) {
  const run = useAction();
  const plots = usePlotOptions(farmId);
  const source: Row = flow ?? template ?? TEMPLATES[0];
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>((source.nodes as WorkflowNode[]).map(toFlow));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(source.edges.map((e: Row) => ({ id: `${e.from}-${e.to}`, source: e.from, target: e.to })));
  const [meta, setMeta] = useState({ name: flow?.name ?? source.name, cooldownMinutes: flow?.cooldownMinutes ?? 60, enabled: flow?.enabled ?? false });
  const [selected, setSelected] = useState('');
  const current = nodes.find((n) => n.id === selected);
  const plain = nodes.map((n) => ({ id: n.id, kind: n.data.kind, type: n.data.type, config: n.data.config, position: n.position }));
  const links = edges.map((e) => ({ from: e.source, to: e.target }));
  const errors = validateWorkflow(plain, links);

  const add = (kind: WorkflowNode['kind'], type: string) => {
    if (!type) return;
    const id = `n${Date.now().toString(36)}`;
    setNodes((all) => [...all, toFlow({ id, kind, type, config: {}, position: { x: 80 + all.length * 40, y: 180 + (all.length % 3) * 50 } }, 0)]);
    setSelected(id);
  };
  const configure = (key: string, value: string | number) => setNodes((all) => all.map((n) => {
    if (n.id !== selected) return n;
    const config = { ...n.data.config };
    if (value === '') delete config[key]; else config[key] = value;
    return { ...n, data: { ...n.data, config } };
  }));
  const save = () => run(async () => {
    const body = { ...meta, nodes: plain, edges: links };
    const res = flow ? await api.patch(`/workflows/${flow._id}`, body) : await api.post('/workflows', { farmId, ...body });
    onSaved(res.data.data._id);
  }, 'Workflow saved.');

  return (
    <Panel title={flow ? `Edit: ${flow.name} (v${flow.version})` : 'New workflow'} subtitle="Drag nodes, then drag from one handle to another to connect. Select a node or line and press Delete to remove it.">
      <div className="flex flex-wrap gap-2 mb-3">
        {(Object.keys(TYPES) as Array<keyof typeof TYPES>).map((kind) => (
          <select key={kind} aria-label={`Add ${kind}`} className="ft-input !w-auto !py-1" value="" onChange={(e) => add(kind, e.target.value)}>
            <option value="">+ {titleCase(kind)}</option>
            {TYPES[kind].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
          </select>
        ))}
      </div>
      <div className="h-96 rounded-md border border-line dark:border-darkline bg-white">
        <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} fitView deleteKeyCode={['Delete', 'Backspace']}
          onConnect={(c: Connection) => setEdges((all) => addEdge(c, all))} onNodeClick={(_, n) => setSelected(n.id)}>
          <Background /><Controls />
        </ReactFlow>
      </div>
      {current && (
        <div className="grid sm:grid-cols-4 gap-3 mt-3 items-end">
          <div className="text-sm font-semibold">{current.data.label}</div>
          {(CONFIG[current.data.type] ?? []).map((f) => {
            const value = current.data.config[f.key] ?? '';
            const options = f.options === 'plots' ? plots : f.options?.map((o) => ({ value: o, label: titleCase(o) }));
            return (
              <label key={f.key} className="text-xs">{f.label}
                {options
                  ? <select className="ft-input block" value={value} onChange={(e) => configure(f.key, e.target.value)}><option value="">—</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input className="ft-input block" type={f.number ? 'number' : 'text'} value={value} onChange={(e) => configure(f.key, f.number && e.target.value !== '' ? Number(e.target.value) : e.target.value)} />}
              </label>
            );
          })}
          <button type="button" className="text-xs text-danger underline text-left" onClick={() => { setNodes((all) => all.filter((n) => n.id !== selected)); setEdges((all) => all.filter((e) => e.source !== selected && e.target !== selected)); }}>Remove node</button>
        </div>
      )}
      {errors.length > 0 && <ul className="mt-3 text-xs text-danger list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="flex flex-wrap items-end gap-3 mt-3">
        <label className="text-xs">Name<input className="ft-input block" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /></label>
        <label className="text-xs">Cooldown (minutes)<input type="number" min={5} className="ft-input block !w-28" value={meta.cooldownMinutes} onChange={(e) => setMeta({ ...meta, cooldownMinutes: Number(e.target.value) })} /></label>
        <label className="flex items-center gap-2 text-xs pb-2"><input type="checkbox" className="accent-forest" checked={meta.enabled} onChange={(e) => setMeta({ ...meta, enabled: e.target.checked })} />Enabled</label>
        <button type="button" className="ft-btn-primary" disabled={meta.enabled && errors.length > 0} onClick={() => void save()}>Save workflow</button>
        {flow && <button type="button" className="ft-btn-secondary" onClick={() => void run(() => api.post(`/workflows/${flow._id}/test`), 'Test run recorded. No changes were made.')}>Test saved version</button>}
      </div>
    </Panel>
  );
}

function Workflows({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data } = useRecords<Row>('/workflows', farmId);
  const [selected, setSelected] = useState('');
  const [template, setTemplate] = useState<Row | null>(null);
  if (!data) return null;
  const flow = data.flows.find((f: Row) => f._id === selected) ?? null;
  const runs = data.runs.filter((r: Row) => !flow || r.workflowId === flow._id);
  return (
    <div className="space-y-5">
      <PageHeader title="Automation Workflows" description="Virtual rules checked after each simulation step." badge={badge} />
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className={cn(!flow && !template ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')} onClick={() => { setSelected(''); setTemplate(null); }}>+ New</button>
        {TEMPLATES.map((t) => <button key={t.name} type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => { setSelected(''); setTemplate(t); }}>Template: {t.name}</button>)}
        {data.flows.map((f: Row) => <button key={f._id} type="button" className={cn(flow?._id === f._id ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')} onClick={() => setSelected(f._id)}>{f.enabled ? '● ' : '○ '}{f.name}</button>)}
      </div>
      <Editor key={flow ? `${flow._id}-${flow.version}` : (template?.name as string) ?? 'new'} farmId={farmId} flow={flow} template={template} onSaved={setSelected} />
      {flow && (
        <Panel title="Versions" actions={<button type="button" className="text-xs text-danger underline" onClick={() => confirm(`Delete "${flow.name}"?`) && void run(() => api.delete(`/workflows/${flow._id}`))}>Delete workflow</button>}>
          <Table head={['Version', 'Saved', '']} rows={[...flow.history].reverse().map((h: Row) => [`v${h.version}`, moment(h.savedAt), <button type="button" className="text-xs underline" onClick={() => void run(() => api.patch(`/workflows/${flow._id}`, { nodes: h.nodes, edges: h.edges }), 'Version restored.')}>Restore</button>])} />
        </Panel>
      )}
      <Panel title="Execution history and errors">
        <Table head={['When', 'Mode', 'Status', 'Results']} rows={runs.map((r: Row) => [moment(r.createdAt), r.mode, <Tag tone={r.status === 'succeeded' ? 'good' : r.status === 'failed' ? 'bad' : 'muted'}>{r.status}</Tag>, <span className="text-xs">{r.results.join(' ')}</span>])} />
      </Panel>
    </div>
  );
}
export const WorkflowsPage = () => <FarmGate>{(id) => <Workflows farmId={id} />}</FarmGate>;
