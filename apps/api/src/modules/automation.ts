/** Approval center, farm agents and no-code workflows. */
import { Router } from 'express';
import cron, { type ScheduledTask } from 'node-cron';
import { Schema } from 'mongoose';
import { z } from 'zod';
import {
  AGENTS, evaluateWorkflow, runAgent, superviseAgents, validateWorkflow, type AgentInput, type AgentName, type AutomationContext, type Finding,
} from '@farmtwin/simulation-engine';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { authenticate, canAccessFarm, writeAuditLog } from '../middleware';
import { Farm, Sensor, User } from '../models';
import { actionSchema, executeAction, SAFE_ACTIONS } from '../services/actions.service';
import { gatherFacts } from '../services/facts.service';
import { tickHooks } from '../simulation/hooks';
import { emitFarmEvent } from '../sockets';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { pricesFor } from './analytics';
import { farmContext, farmModel, ownedDoc, type Doc } from './core';

const Mixed = Schema.Types.Mixed;
type FarmDoc = InstanceType<typeof Farm>;
const NINETY_DAYS = 90 * 86400;

/* ───────────── Approvals ───────────── */
export const ApprovalRequest = farmModel('ApprovalRequest', {
  source: String, title: String, reason: String, action: Mixed, dedupeKey: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'failed'], default: 'pending' },
  decidedBy: { type: Schema.Types.ObjectId }, decidedAt: Date, result: String,
}, [[{ farmId: 1, status: 1, createdAt: -1 }]], { minimize: false });

/** Queues a proposal unless an identical one is already waiting. */
export async function proposeAction(farm: FarmDoc, userId: string, input: { source: string; title: string; reason: string; action: unknown }) {
  const action = actionSchema.parse(input.action);
  const dedupeKey = JSON.stringify(action);
  const existing = await ApprovalRequest.findOne({ farmId: farm._id, dedupeKey, status: 'pending' });
  if (existing) return existing;
  return ApprovalRequest.create({ farmId: farm._id, createdBy: userId, source: input.source, title: input.title, reason: input.reason, action, dedupeKey });
}

const approvalRouter = Router();
approvalRouter.use(authenticate);
approvalRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  sendSuccess(res, await ApprovalRequest.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(100));
}));
approvalRouter.post('/:id/:decision', asyncHandler(async (req, res) => {
  const decision = z.enum(['approve', 'reject']).parse(req.params.decision);
  const { ctx } = await ownedDoc(ApprovalRequest, req.params.id, req.user!, true);
  // Claim it atomically so two clicks can never run the action twice.
  const doc: Doc = await ApprovalRequest.findOneAndUpdate(
    { _id: req.params.id, status: 'pending' },
    { $set: { status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: req.user!.sub, decidedAt: new Date() } },
    { new: true }
  );
  if (!doc) throw ApiError.conflict('This request was already decided');
  if (decision === 'approve') {
    try {
      doc.result = await executeAction(ctx.farm, req.user!.sub, doc.action);
    } catch (err) {
      doc.status = 'failed';
      doc.result = err instanceof Error ? err.message : 'The action failed';
    }
    await doc.save();
  }
  await writeAuditLog(req, `APPROVAL_${decision.toUpperCase()}`, 'ApprovalRequest', doc.id);
  sendSuccess(res, doc);
}));

/* ───────────── Shared context ───────────── */
export async function automationContext(farm: FarmDoc, previousStages: Record<string, string> = {}): Promise<{ input: AgentInput; context: AutomationContext }> {
  const facts = await gatherFacts(farm, await pricesFor(farm.id));
  const faultySensors = await Sensor.countDocuments({ farmId: farm._id, status: 'faulty' });
  const context: AutomationContext = {
    hour: new Date().getHours(),
    plots: facts.plots.map((p) => ({ id: p.id, name: p.name, cropName: p.cropName, moisture: p.soilMoisture, stage: p.growthStage, stress: p.stressScore, growthPercent: p.growthPercent, ph: p.soilPh, nitrogen: p.nitrogen, areaAcres: p.areaInAcres, yieldKg: p.estimatedYieldKg })),
    airTemperature: facts.latest?.airTemperature ?? facts.weather?.temperatureC ?? 28,
    tankPercent: farm.currentTankLevelPercent,
    rainfallMm: facts.latest?.rainfall ?? 0,
    forecastRainMm: facts.risk.forecastRainMm,
    budgetUsedPercent: facts.risk.budgetInr ? (facts.risk.spentInr / facts.risk.budgetInr) * 100 : 0,
    faultySensors,
    availableWaterLiters: facts.risk.storedWaterLiters,
    previousStages,
  };
  return { context, input: { context, risk: facts.risk, irrigationMethod: farm.irrigationMethod } };
}

/* ───────────── Agents ───────────── */
export const AgentConfiguration = farmModel('AgentConfiguration', {
  agent: { type: String, required: true }, enabled: { type: Boolean, default: false }, intervalMinutes: { type: Number, default: 360 },
  autoApproveSafe: { type: Boolean, default: false }, maxProposals: { type: Number, default: 5 }, lastRunAt: Date,
}, [[{ farmId: 1, agent: 1 }, { unique: true }]]);
export const AgentExecution = farmModel('AgentExecution', {
  agent: String, trigger: String, status: String, input: Mixed, output: Mixed, log: [String], error: String, durationMs: Number,
}, [[{ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS }]]);

const outputSchema = z.object({
  summary: z.string(),
  conflicts: z.array(z.string()).optional(),
  findings: z.array(z.object({ level: z.enum(['info', 'warning', 'critical']), title: z.string(), explanation: z.string(), agent: z.string().optional(), plotId: z.string().optional(), action: z.object({ type: z.string(), params: z.record(z.union([z.string(), z.number()])) }).optional() })).max(500),
});
const AGENT_NAMES = Object.keys(AGENTS) as [AgentName];

export async function executeAgent(farm: FarmDoc, agent: AgentName, trigger: 'manual' | 'schedule', userId: string) {
  const started = Date.now();
  const config: Doc = await AgentConfiguration.findOneAndUpdate({ farmId: farm._id, agent }, { $set: { lastRunAt: new Date() } }, { new: true, upsert: true, setDefaultsOnInsert: true });
  const log: string[] = [];
  try {
    const { input } = await automationContext(farm);
    log.push(`Read ${input.context.plots.length} plot(s) and current farm conditions.`);
    const output = outputSchema.parse(agent === 'supervisor' ? superviseAgents(input) : runAgent(agent, input));
    const proposals = (output.findings as Finding[]).filter((f) => f.action).slice(0, config.maxProposals);
    for (const finding of proposals) {
      const request: Doc = await proposeAction(farm, userId, { source: `agent:${agent}`, title: finding.title, reason: finding.explanation, action: finding.action });
      if (config.autoApproveSafe && SAFE_ACTIONS.has(finding.action!.type) && request.status === 'pending') {
        request.result = await executeAction(farm, userId, request.action);
        Object.assign(request, { status: 'approved', decidedAt: new Date() });
        await request.save();
        log.push(`Auto-applied safe action: ${request.result}`);
      } else {
        log.push(`Proposed for approval: ${finding.title}`);
      }
    }
    return await AgentExecution.create({ farmId: farm._id, agent, trigger, status: 'succeeded', input: { plots: input.context.plots.length, risk: input.risk }, output, log, durationMs: Date.now() - started });
  } catch (err) {
    log.push('The run stopped with an error.');
    return AgentExecution.create({ farmId: farm._id, agent, trigger, status: 'failed', log, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started });
  }
}

const agentRouter = Router();
agentRouter.use(authenticate);
agentRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const [configs, runs] = await Promise.all([
    AgentConfiguration.find({ farmId: ctx.farm._id }) as Promise<Doc[]>,
    AgentExecution.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(60) as Promise<Doc[]>,
  ]);
  sendSuccess(res, {
    agents: AGENT_NAMES.map((agent) => {
      const c = configs.find((x) => x.agent === agent);
      return { agent, label: AGENTS[agent], enabled: c?.enabled ?? false, intervalMinutes: c?.intervalMinutes ?? 360, autoApproveSafe: c?.autoApproveSafe ?? false, maxProposals: c?.maxProposals ?? 5, lastRunAt: c?.lastRunAt ?? null };
    }),
    runs,
  });
}));
agentRouter.put('/:agent', asyncHandler(async (req, res) => {
  const agent = z.enum(AGENT_NAMES).parse(req.params.agent);
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const body = z.object({ enabled: z.boolean().optional(), intervalMinutes: z.number().int().min(15).max(10080).optional(), autoApproveSafe: z.boolean().optional(), maxProposals: z.number().int().min(0).max(20).optional() }).parse(req.body);
  sendSuccess(res, await AgentConfiguration.findOneAndUpdate({ farmId: ctx.farm._id, agent }, { $set: body }, { new: true, upsert: true, setDefaultsOnInsert: true }));
}));
agentRouter.post('/:agent/run', asyncHandler(async (req, res) => {
  const agent = z.enum(AGENT_NAMES).parse(req.params.agent);
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  sendSuccess(res, await executeAgent(ctx.farm, agent, 'manual', req.user!.sub), 201);
}));

/* ───────────── Workflows ───────────── */
export const AutomationWorkflow = farmModel('AutomationWorkflow', {
  name: { type: String, required: true }, enabled: { type: Boolean, default: false }, cooldownMinutes: { type: Number, default: 60 },
  nodes: [Mixed], edges: [Mixed], version: { type: Number, default: 1 }, history: [Mixed], lastRunAt: Date, lastStages: Mixed,
}, [], { minimize: false });
export const WorkflowExecution = farmModel('WorkflowExecution', {
  workflowId: { type: Schema.Types.ObjectId, required: true }, version: Number, mode: String, status: String, steps: [Mixed], results: [String], error: String,
}, [[{ workflowId: 1, createdAt: -1 }], [{ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS }]]);

const node = z.object({ id: z.string().min(1).max(40), kind: z.enum(['trigger', 'condition', 'action']), type: z.string().max(40), config: z.record(z.union([z.string().max(500), z.number()])).default({}), position: z.object({ x: z.number(), y: z.number() }).optional() });
const workflowSchema = z.object({
  name: z.string().trim().min(2).max(80), enabled: z.boolean().default(false), cooldownMinutes: z.number().int().min(5).max(10080).default(60),
  nodes: z.array(node).max(30), edges: z.array(z.object({ from: z.string(), to: z.string() })).max(60),
});
const check = (nodes: unknown, edges: unknown, enabled: boolean) => {
  const errors = validateWorkflow(nodes as never, edges as never);
  if (enabled && errors.length) throw ApiError.badRequest(errors.join(' '));
  return errors;
};

async function runWorkflow(farm: FarmDoc, flow: Doc, mode: 'test' | 'live', userId: string) {
  const { context } = await automationContext(farm, flow.lastStages ?? {});
  const run = evaluateWorkflow(flow.nodes, flow.edges, context);
  if (mode === 'live') {
    flow.lastStages = Object.fromEntries(context.plots.map((p) => [p.id, p.stage]));
    if (run.fired) flow.lastRunAt = new Date();
    await flow.save();
    if (!run.fired) return null;
  }
  const results: string[] = [];
  let error: string | undefined;
  for (const { node: step, plots } of run.actions) {
    const c = step.config;
    const title = String(c.title || flow.name);
    const request = (type: string, params: object) => ({ type, params });
    // Plot-based actions repeat for each plot that reached this step.
    const perPlot = ['schedule_irrigation', 'create_task'].includes(step.type);
    for (const plot of perPlot ? plots : [plots[0]]) {
      try {
        const action =
          step.type === 'notify' ? request('notify', { title, message: String(c.message || `Workflow "${flow.name}" fired.`) })
          : step.type === 'schedule_irrigation' ? request('schedule_irrigation', { plotId: plot.id, inHours: Number(c.inHours ?? 1), ...(c.liters ? { liters: Number(c.liters) } : {}) })
          : step.type === 'create_task' ? request('create_task', { title: `${title}: ${plot.name}`, plotId: plot.id, dueInDays: Number(c.dueInDays ?? 1) })
          : step.type === 'request_approval' ? request('notify', { title, message: String(c.message || 'Approved workflow step.') })
          : request(step.type, step.type === 'generate_report' ? { reportType: String(c.reportType || 'farm_health') } : {});
        actionSchema.parse(action);
        if (mode === 'test') results.push(`Would run ${step.type}${plot && perPlot ? ` for ${plot.name}` : ''}.`);
        else if (step.type === 'request_approval') {
          await proposeAction(farm, userId, { source: `workflow:${flow.name}`, title, reason: String(c.message || 'A workflow asks for your approval.'), action });
          results.push('Approval requested.');
        } else results.push(await executeAction(farm, userId, action));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        results.push(`${step.type} failed: ${error}`);
      }
    }
  }
  const doc = await WorkflowExecution.create({
    farmId: farm._id, workflowId: flow._id, version: flow.version, mode, steps: run.steps, results, error,
    status: !run.fired ? 'not_triggered' : error ? 'failed' : 'succeeded',
  });
  if (mode === 'live') emitFarmEvent(farm.id, 'farm:updated', { farmId: farm.id, updatedAt: new Date().toISOString() });
  return doc;
}

const running = new Set<string>();
export async function runEnabledWorkflows(farmId: string, onlyScheduled = false) {
  if (running.has(farmId)) return;
  running.add(farmId);
  try {
    const flows: Doc[] = await AutomationWorkflow.find({ farmId, enabled: true }).limit(25);
    if (!flows.length) return;
    const farm = await Farm.findById(farmId);
    if (!farm) return;
    for (const flow of flows) {
      const trigger = flow.nodes.find((n: Doc) => n.kind === 'trigger');
      if (onlyScheduled && trigger?.type !== 'scheduled_time') continue;
      // The cooldown stops a workflow from re-firing on conditions its own actions have not yet changed.
      if (flow.lastRunAt && Date.now() - flow.lastRunAt.getTime() < flow.cooldownMinutes * 60000) continue;
      await runWorkflow(farm, flow, 'live', farm.ownerId.toString());
    }
  } finally {
    running.delete(farmId);
  }
}
tickHooks.push(({ farmId }) => runEnabledWorkflows(farmId));

const workflowRouter = Router();
workflowRouter.use(authenticate);
workflowRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const [flows, runs] = await Promise.all([
    AutomationWorkflow.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }),
    WorkflowExecution.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(50),
  ]);
  sendSuccess(res, { flows, runs });
}));
workflowRouter.post('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const data = workflowSchema.parse(req.body);
  const errors = check(data.nodes, data.edges, data.enabled);
  if ((await AutomationWorkflow.countDocuments({ farmId: ctx.farm._id })) >= 25) throw ApiError.conflict('A farm can have at most 25 workflows');
  const doc: Doc = await AutomationWorkflow.create({ ...data, farmId: ctx.farm._id, createdBy: req.user!.sub });
  sendSuccess(res, { ...doc.toObject(), errors }, 201);
}));
workflowRouter.patch('/:id', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(AutomationWorkflow, req.params.id, req.user!, true);
  const parsed = workflowSchema.partial().parse(req.body) as Record<string, unknown>;
  const data = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in req.body));
  const nodes = (data.nodes ?? doc.nodes) as unknown[];
  const edges = (data.edges ?? doc.edges) as unknown[];
  const errors = check(nodes, edges, (data.enabled as boolean | undefined) ?? doc.enabled);
  if (data.nodes || data.edges) {
    doc.history = [...doc.history, { version: doc.version, nodes: doc.nodes, edges: doc.edges, savedAt: new Date() }].slice(-20);
    doc.version += 1;
  }
  doc.set(data);
  await doc.save();
  sendSuccess(res, { ...doc.toObject(), errors });
}));
workflowRouter.post('/:id/test', asyncHandler(async (req, res) => {
  const { doc, ctx } = await ownedDoc(AutomationWorkflow, req.params.id, req.user!, true);
  check(doc.nodes, doc.edges, true);
  sendSuccess(res, await runWorkflow(ctx.farm, doc, 'test', req.user!.sub));
}));
workflowRouter.delete('/:id', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(AutomationWorkflow, req.params.id, req.user!, true);
  await WorkflowExecution.deleteMany({ workflowId: doc._id });
  await doc.deleteOne();
  sendSuccess(res, { deleted: true });
}));

/* ───────────── Scheduling ───────────── */
export async function runDueAutomation(now = new Date()) {
  const configs: Doc[] = await AgentConfiguration.find({ enabled: true }).limit(500);
  for (const c of configs) {
    if (c.lastRunAt && now.getTime() - c.lastRunAt.getTime() < c.intervalMinutes * 60000) continue;
    const farm = await Farm.findById(c.farmId);
    if (!farm) continue;
    // Scheduled runs act as the farm owner, and stop if that account is disabled.
    const owner = await User.findById(farm.ownerId).select('role isActive');
    if (!owner?.isActive) continue;
    await canAccessFarm(farm.id, { sub: owner.id, role: owner.role } as never, true);
    await executeAgent(farm, c.agent, 'schedule', owner.id);
  }
  for (const farmId of await AutomationWorkflow.distinct('farmId', { enabled: true })) await runEnabledWorkflows(String(farmId), true);
}

let task: ScheduledTask | null = null;
export function startAutomationJobs() {
  if (env.isTest || task) return;
  task = cron.schedule('*/5 * * * *', () => void runDueAutomation().catch((err) => logger.error('Automation job failed', { err: String(err) })));
}
export const stopAutomationJobs = () => { task?.stop(); task = null; };

export const automationRoutes: Array<[string, Router]> = [['/approvals', approvalRouter], ['/agents', agentRouter], ['/workflows', workflowRouter]];
