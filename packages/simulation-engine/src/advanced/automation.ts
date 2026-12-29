/** Workflow validation/evaluation and the rule-based farm agents. Pure functions: nothing here changes data. */
import { findCropProfile } from '../crops';
import type { RiskInput } from './insight';
import { assessRisks } from './insight';

export interface AutomationPlot { id: string; name: string; cropName: string; moisture: number; stage: string; stress: number; growthPercent: number; ph: number; nitrogen: number; areaAcres: number; yieldKg: number }

export interface AutomationContext {
  hour: number;
  plots: AutomationPlot[];
  airTemperature: number;
  tankPercent: number;
  rainfallMm: number;
  forecastRainMm: number;
  budgetUsedPercent: number;
  faultySensors: number;
  availableWaterLiters: number;
  previousStages: Record<string, string>;
}

export const TRIGGERS = ['soil_moisture_below', 'temperature_above', 'tank_below', 'scheduled_time', 'rainfall', 'growth_stage_changed', 'budget_exceeded', 'sensor_malfunction'] as const;
export const CONDITIONS = ['crop_type', 'farm_plot', 'weather', 'sensor_value', 'time_of_day', 'available_water'] as const;
export const WORKFLOW_ACTIONS = ['notify', 'schedule_irrigation', 'pause_irrigation', 'create_task', 'generate_report', 'run_simulation', 'request_approval'] as const;

export interface WorkflowNode { id: string; kind: 'trigger' | 'condition' | 'action'; type: string; config: Record<string, string | number> }
export interface WorkflowEdge { from: string; to: string }
export const MAX_WORKFLOW_NODES = 30;

export function validateWorkflow(nodes: WorkflowNode[], edges: WorkflowEdge[]): string[] {
  const errors: string[] = [];
  const ids = new Set(nodes.map((n) => n.id));
  if (nodes.length > MAX_WORKFLOW_NODES) errors.push(`A workflow can have at most ${MAX_WORKFLOW_NODES} nodes.`);
  if (ids.size !== nodes.length) errors.push('Node ids must be unique.');
  const triggers = nodes.filter((n) => n.kind === 'trigger');
  if (triggers.length !== 1) errors.push('Add exactly one trigger.');
  if (!nodes.some((n) => n.kind === 'action')) errors.push('Add at least one action.');
  const known: Record<string, readonly string[]> = { trigger: TRIGGERS, condition: CONDITIONS, action: WORKFLOW_ACTIONS };
  for (const n of nodes) if (!known[n.kind]?.includes(n.type)) errors.push(`Unknown ${n.kind} "${n.type}".`);
  if (edges.some((e) => !ids.has(e.from) || !ids.has(e.to))) errors.push('A connection points to a missing node.');
  if (edges.some((e) => triggers.some((t) => t.id === e.to))) errors.push('Nothing can connect into the trigger.');

  const next = (id: string) => edges.filter((e) => e.from === id).map((e) => e.to);
  const state = new Map<string, 'open' | 'done'>();
  let cycle = false;
  const visit = (id: string) => {
    if (state.get(id) === 'open') cycle = true;
    if (state.has(id)) return;
    state.set(id, 'open');
    next(id).forEach(visit);
    state.set(id, 'done');
  };
  nodes.forEach((n) => visit(n.id));
  if (cycle) errors.push('Connections form a loop. Workflows must flow in one direction.');
  if (!cycle && triggers.length === 1) {
    const reached = new Set<string>();
    const walk = (id: string) => { if (!reached.has(id)) { reached.add(id); next(id).forEach(walk); } };
    walk(triggers[0].id);
    if (nodes.some((n) => !reached.has(n.id))) errors.push('Every node must be connected to the trigger.');
  }
  return errors;
}

/** Plots that satisfy the trigger, or null when it did not fire. */
function fire(node: WorkflowNode, c: AutomationContext): AutomationPlot[] | null {
  const v = Number(node.config.value ?? 0);
  const all = (hit: boolean) => (hit ? c.plots : null);
  const some = (list: AutomationPlot[]) => (list.length ? list : null);
  switch (node.type) {
    case 'soil_moisture_below': return some(c.plots.filter((p) => p.moisture < v));
    case 'temperature_above': return all(c.airTemperature > v);
    case 'tank_below': return all(c.tankPercent < v);
    case 'scheduled_time': return all(c.hour === v);
    case 'rainfall': return all(c.rainfallMm > v);
    case 'growth_stage_changed': return some(c.plots.filter((p) => c.previousStages[p.id] && c.previousStages[p.id] !== p.stage));
    case 'budget_exceeded': return all(c.budgetUsedPercent > (v || 100));
    case 'sensor_malfunction': return all(c.faultySensors > 0);
    default: return null;
  }
}

function filter(node: WorkflowNode, plots: AutomationPlot[], c: AutomationContext): AutomationPlot[] {
  const cfg = node.config;
  const value = Number(cfg.value ?? 0);
  const pass = (hit: boolean) => (hit ? plots : []);
  switch (node.type) {
    case 'crop_type': return plots.filter((p) => p.cropName.toLowerCase() === String(cfg.value).toLowerCase());
    case 'farm_plot': return plots.filter((p) => p.id === cfg.value);
    case 'weather': return pass(cfg.value === 'rain_expected' ? c.forecastRainMm > 5 : cfg.value === 'hot' ? c.airTemperature >= 35 : c.forecastRainMm <= 5);
    case 'sensor_value': {
      const below = cfg.operator === 'below';
      const test = (x: number) => (below ? x < value : x > value);
      if (cfg.metric === 'temperature') return pass(test(c.airTemperature));
      if (cfg.metric === 'tank') return pass(test(c.tankPercent));
      return plots.filter((p) => test(p.moisture));
    }
    case 'time_of_day': {
      const from = Number(cfg.from ?? 0), to = Number(cfg.to ?? 23);
      return pass(from <= to ? c.hour >= from && c.hour <= to : c.hour >= from || c.hour <= to);
    }
    case 'available_water': return pass(c.availableWaterLiters >= value);
    default: return [];
  }
}

/** Walks the graph once. Each node runs at most one time, so a run always terminates. */
export function evaluateWorkflow(nodes: WorkflowNode[], edges: WorkflowEdge[], c: AutomationContext) {
  const steps: Array<{ nodeId: string; type: string; passed: boolean; plots: string[] }> = [];
  const actions: Array<{ node: WorkflowNode; plots: AutomationPlot[] }> = [];
  const trigger = nodes.find((n) => n.kind === 'trigger');
  if (!trigger || validateWorkflow(nodes, edges).length) return { fired: false, steps, actions };
  const inputs = new Map<string, Map<string, AutomationPlot>>();
  const waiting = new Map(nodes.map((n) => [n.id, edges.filter((e) => e.to === n.id).length]));
  const reached = new Set<string>([trigger.id]);
  const queue = [trigger];
  while (queue.length) {
    const node = queue.shift()!;
    let out: AutomationPlot[] = [];
    let passed = false;
    if (node.kind === 'trigger') {
      const hit = fire(node, c);
      passed = hit !== null;
      out = hit ?? [];
    } else if (reached.has(node.id)) {
      const incoming = [...(inputs.get(node.id)?.values() ?? [])];
      if (node.kind === 'condition') {
        out = filter(node, incoming, c);
        passed = out.length > 0;
      } else {
        out = incoming;
        passed = true;
        actions.push({ node, plots: incoming });
      }
    }
    steps.push({ nodeId: node.id, type: node.type, passed, plots: out.map((p) => p.name) });
    for (const edge of edges.filter((e) => e.from === node.id)) {
      if (passed) {
        reached.add(edge.to);
        const merged = inputs.get(edge.to) ?? new Map<string, AutomationPlot>();
        out.forEach((p) => merged.set(p.id, p));
        inputs.set(edge.to, merged);
      }
      waiting.set(edge.to, waiting.get(edge.to)! - 1);
      if (waiting.get(edge.to) === 0) queue.push(nodes.find((n) => n.id === edge.to)!);
    }
  }
  return { fired: steps[0]?.passed ?? false, steps, actions };
}

/* ───── Agents ───── */
export const AGENTS = {
  soil: 'Soil Health', weather: 'Weather Monitoring', irrigation: 'Irrigation Planning', growth: 'Crop Growth', yield: 'Yield Estimation',
  pest: 'Pest Risk', finance: 'Financial Analysis', sustainability: 'Sustainability', market: 'Market Intelligence', supervisor: 'Farm Supervisor',
} as const;
export type AgentName = keyof typeof AGENTS;

export interface AgentInput { context: AutomationContext; risk: RiskInput; irrigationMethod: string }
export interface Finding {
  level: 'info' | 'warning' | 'critical';
  title: string;
  explanation: string;
  agent?: AgentName;
  plotId?: string;
  /** A proposal only. It runs after a person approves it. */
  action?: { type: string; params: Record<string, string | number> };
}
export interface AgentOutput { summary: string; findings: Finding[] }

const out = (findings: Finding[], ok: string): AgentOutput => ({ summary: findings.length ? `${findings.length} item(s) need attention.` : ok, findings });
const riskOf = (i: AgentInput, category: string) => assessRisks(i.risk).find((r) => r.category === category)!;
const fromRisk = (i: AgentInput, category: string, title: string): Finding[] => {
  const r = riskOf(i, category);
  return r.severity === 'low' ? [] : [{ level: r.severity === 'high' ? 'critical' : 'warning', title, explanation: `${r.factors.join('; ')}. ${r.mitigation.join('. ')}.` }];
};

const RULES: Record<Exclude<AgentName, 'supervisor'>, (i: AgentInput) => AgentOutput> = {
  soil: ({ context }) => out(context.plots.flatMap((p): Finding[] => {
    const problems = [p.ph < 6 && `pH ${p.ph} is acidic`, p.ph > 7.8 && `pH ${p.ph} is alkaline`, p.nitrogen < 60 && `nitrogen index ${Math.round(p.nitrogen)} is low`].filter(Boolean);
    return problems.length ? [{ level: 'warning', plotId: p.id, title: `Test the soil of ${p.name}`, explanation: `${problems.join(' and ')} (simulated values). Confirm with a laboratory before amending.`, action: { type: 'create_task', params: { title: `Collect soil sample: ${p.name}`, plotId: p.id, dueInDays: 7 } } }] : [];
  }), 'Recorded soil values are within range.'),
  weather: ({ context }) => out([
    ...(context.airTemperature >= 38 ? [{ level: 'warning' as const, title: 'Heat alert', explanation: `Air temperature is ${context.airTemperature}°C. Irrigate in the cooler hours.` }] : []),
    ...(context.forecastRainMm >= 20 ? [{ level: 'warning' as const, title: 'Rain expected', explanation: `${context.forecastRainMm} mm is forecast. Delay irrigation and check drainage.`, action: { type: 'pause_irrigation', params: {} } }] : []),
  ], 'No weather concerns in the current data.'),
  irrigation: ({ context }) => out(context.plots.flatMap((p): Finding[] => {
    const crop = findCropProfile(p.cropName);
    if (p.moisture >= crop.moistureOptimalMin) return [];
    return [{ level: p.moisture < crop.moistureOptimalMin - 15 ? 'critical' : 'warning', plotId: p.id, title: `Irrigate ${p.name}`, explanation: `Moisture ${Math.round(p.moisture)}% is below the ${crop.moistureOptimalMin}% lower limit for ${p.cropName}.`, action: { type: 'schedule_irrigation', params: { plotId: p.id, inHours: 2 } } }];
  }), 'Every plot is within its moisture range.'),
  growth: ({ context }) => out(context.plots.flatMap((p): Finding[] => {
    if (p.growthPercent >= 90) return [{ level: 'info', plotId: p.id, title: `Plan harvest of ${p.name}`, explanation: `${p.cropName} is at ${Math.round(p.growthPercent)}% growth.`, action: { type: 'create_task', params: { title: `Prepare harvest: ${p.name}`, plotId: p.id, dueInDays: 5 } } }];
    return p.stress >= 40 ? [{ level: 'warning', plotId: p.id, title: `Inspect ${p.name}`, explanation: `Stress score is ${Math.round(p.stress)}/100.`, action: { type: 'create_task', params: { title: `Field inspection: ${p.name}`, plotId: p.id, dueInDays: 1 } } }] : [];
  }), 'Crops are developing without notable stress.'),
  yield: ({ context }) => {
    const rows = context.plots.map((p) => ({ p, typical: findCropProfile(p.cropName).baselineYieldKgPerAcre * p.areaAcres }));
    const low = rows.filter((r) => r.typical > 0 && r.p.yieldKg < r.typical * 0.75);
    const total = Math.round(context.plots.reduce((s, p) => s + p.yieldKg, 0));
    return { summary: `Estimated total yield ${total} kg.`, findings: low.map(({ p, typical }) => ({ level: 'warning' as const, plotId: p.id, title: `Low yield outlook: ${p.name}`, explanation: `Estimate ${Math.round(p.yieldKg)} kg is under 75% of the catalogue average of ${Math.round(typical)} kg.` })) };
  },
  pest: (i) => out(fromRisk(i, 'pest_outbreak', 'Conditions favour pests and disease'), 'Humidity rules raise no pest concern.'),
  finance: (i) => out(fromRisk(i, 'budget', 'Budget is under pressure'), i.risk.budgetInr ? 'Spending is within budget.' : 'No budget is set.'),
  sustainability: (i) => out(i.irrigationMethod === 'flood' ? [{ level: 'info', title: 'Flood irrigation uses more water', explanation: 'Drip or sprinkler irrigation would reduce the modelled water demand. Compare them in the What-If lab.' }] : [], 'No sustainability concern from the irrigation method.'),
  market: (i) => i.risk.prices.length ? out(fromRisk(i, 'market_price', 'A tracked price has fallen'), 'Tracked prices are near their recorded average.') : { summary: 'No market prices are recorded for these crops, so there is nothing to assess.', findings: [] },
};

export function runAgent(name: Exclude<AgentName, 'supervisor'>, input: AgentInput): AgentOutput {
  const result = RULES[name](input);
  return { ...result, findings: result.findings.map((f) => ({ ...f, agent: name })) };
}

/** Merges every agent's findings, flags contradictions and orders by urgency. */
export function superviseAgents(input: AgentInput): AgentOutput & { conflicts: string[] } {
  const names = Object.keys(RULES) as Array<Exclude<AgentName, 'supervisor'>>;
  let findings = names.flatMap((n) => runAgent(n, input).findings);
  const conflicts: string[] = [];
  const irrigate = findings.filter((f) => f.action?.type === 'schedule_irrigation');
  if (irrigate.length && input.context.forecastRainMm >= 20) {
    conflicts.push(`Irrigation Planning asks to water ${irrigate.length} plot(s) while Weather Monitoring expects ${input.context.forecastRainMm} mm of rain. Waiting is preferred unless a plot is critical.`);
    findings = findings.map((f) => (f.action?.type === 'schedule_irrigation' && f.level !== 'critical' ? { ...f, level: 'info', action: undefined, explanation: `${f.explanation} Held back because rain is expected.` } : f));
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  return { ...out(findings, 'All agents report normal conditions.'), conflicts };
}
