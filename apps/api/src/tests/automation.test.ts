import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers';

describe('approvals, agents and workflows', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let token: string;
  let stranger: string;
  let farmId: string;
  let plotId: string;

  beforeAll(async () => {
    t = await startTestApp('automation');
    token = await t.register('auto@example.com');
    stranger = await t.register('auto-other@example.com');
    farmId = await t.createFarm(token, 'Auto Farm');
    plotId = await t.createPlot(token, farmId, 'Cotton', { area: 2, soilMoisture: 20 });
  }, 120_000);
  afterAll(async () => t.stop());

  const get = async (path: string) => (await t.api('get', path, token)).body.data;
  const schedules = async () => (await get(`/irrigation/schedules?farmId=${farmId}`)) as unknown[];
  const node = (id: string, kind: string, type: string, config: object = {}) => ({ id, kind, type, config });
  const flow = [node('t', 'trigger', 'soil_moisture_below', { value: 40 }), node('c', 'condition', 'crop_type', { value: 'Cotton' }), node('a', 'action', 'create_task', { title: 'Check water' })];
  const edges = [{ from: 't', to: 'c' }, { from: 'c', to: 'a' }];

  it('keeps agent actions as proposals until a person approves, exactly once', async () => {
    const run = await t.api('post', '/agents/irrigation/run', token).send({ farmId });
    expect(run.body.data.status, JSON.stringify(run.body)).toBe('succeeded');
    const [request] = await get(`/approvals?farmId=${farmId}`);
    expect(request.status).toBe('pending');
    expect(await schedules()).toHaveLength(0);
    expect((await t.api('post', `/approvals/${request._id}/approve`, stranger)).status).toBe(403);
    const both = await Promise.all([1, 2].map(() => t.api('post', `/approvals/${request._id}/approve`, token)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await schedules()).toHaveLength(1);
  });

  it('supervises all agents and records the run', async () => {
    const run = await t.api('post', '/agents/supervisor/run', token).send({ farmId });
    expect(run.body.data.output.findings.length).toBeGreaterThan(0);
    expect((await get(`/agents?farmId=${farmId}`)).agents).toHaveLength(10);
  });

  it('rejects loops, tests without side effects and runs enabled workflows once per cooldown', async () => {
    const loop = await t.api('post', '/workflows', token).send({ farmId, name: 'Loop', enabled: true, nodes: flow, edges: [...edges, { from: 'a', to: 'c' }] });
    expect(loop.status).toBe(400);
    const created = (await t.api('post', '/workflows', token).send({ farmId, name: 'Dry plot', enabled: true, nodes: flow, edges })).body.data;
    const tasks = async () => ((await get(`/tasks?farmId=${farmId}`)) as Array<{ title: string; plotId: string }>).filter((x) => x.title.startsWith('Check water'));
    // Keep the plot dry so the trigger still matches.
    await t.api('patch', `/farms/${farmId}/plots/${plotId}`, token).send({ soilMoisture: 20 });
    const test = (await t.api('post', `/workflows/${created._id}/test`, token)).body.data;
    expect(test.mode).toBe('test');
    expect(await tasks()).toHaveLength(0);
    const { runEnabledWorkflows } = await import('../modules/automation');
    await runEnabledWorkflows(farmId);
    await runEnabledWorkflows(farmId);
    const data = await get(`/workflows?farmId=${farmId}`);
    expect(data.runs.filter((r: { mode: string }) => r.mode === 'live')).toHaveLength(1);
  });
});
