import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers';

describe('simulation modules', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let token: string;
  let stranger: string;
  let farmId: string;
  let plotId: string;

  beforeAll(async () => {
    t = await startTestApp('sim-modules');
    token = await t.register('sim@example.com');
    stranger = await t.register('other@example.com');
    farmId = await t.createFarm(token, 'Sim Farm');
    plotId = await t.createPlot(token, farmId, 'Cotton', { area: 3, gridW: 3, gridH: 3 });
  }, 120_000);
  afterAll(async () => t.stop());

  const post = async (path: string, body: object) => {
    const res = await t.api('post', path, token).send({ farmId, ...body });
    expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBeLessThan(300);
    return res.body.data;
  };

  it('computes and stores every scenario type without altering the plot', async () => {
    const before = (await t.api('get', `/farms/${farmId}`, token)).body.data.plots[0];
    const disaster = await post('/disasters', { name: 'Dry spell', type: 'drought', intensity: 80, durationDays: 30 });
    expect(disaster.result.disaster.yieldKg).toBeLessThan(disaster.result.baseline.yieldKg);
    const rotation = await post('/rotations', { name: 'R', areaAcres: 3, slots: [{ year: 1, season: 'kharif', cropName: 'Cotton' }, { year: 2, season: 'kharif', cropName: 'Groundnut' }] });
    expect(rotation.result.monoculture.rows).toHaveLength(2);
    const part = { percent: 50, rowSpacingCm: 60, plantSpacingCm: 20 };
    const inter = await post('/intercrops', { name: 'I', plotId, areaAcres: 3, parts: [{ cropName: 'Cotton', ...part }, { cropName: 'Groundnut', ...part }] });
    expect(inter.result.landEquivalentRatio).toBeGreaterThan(0.8);
    const pest = await post('/pest-simulations', { name: 'P', pest: 'sucking_insects', strategy: 'none', temperatureC: 28, humidity: 65, originPlotId: plotId });
    expect(pest.result.comparison).toHaveLength(4);
    await post('/energy-systems', { name: 'S', panelKw: 5, pumpKw: 3.7, pumpHours: 6 });
    const insurance = await post('/insurance', { name: 'Ins', cropValueInr: 200000, premiumInr: 4000, coveragePercent: 80, deductiblePercent: 5, disasterId: disaster._id });
    expect(insurance.result.disaster.payoutInr).toBeGreaterThanOrEqual(0);
    const opt = await post('/optimizations', { name: 'O', objective: 'balanced', season: 'kharif', irrigationMethod: 'drip', landAcres: 3, waterLiters: 1e8, budgetInr: 500000, labourPersonDays: 1000 });
    expect(opt.result.strategies.length).toBeGreaterThan(1);
    const house = await post('/greenhouses', { name: 'G', cropName: 'Tomato', lengthM: 30, widthM: 10 });
    expect(house.result.hours).toHaveLength(24);
    const after = (await t.api('get', `/farms/${farmId}`, token)).body.data.plots[0];
    expect(after).toEqual(before);
  });

  it('rejects over-allocation, duplicate seasons and foreign access', async () => {
    const part = { percent: 70, rowSpacingCm: 60, plantSpacingCm: 20 };
    const over = await t.api('post', '/intercrops', token).send({ farmId, name: 'X', areaAcres: 2, parts: [{ cropName: 'Cotton', ...part }, { cropName: 'Cumin', ...part }] });
    expect(over.status).toBe(400);
    const slot = { year: 1, season: 'rabi', cropName: 'Wheat' };
    expect((await t.api('post', '/rotations', token).send({ farmId, name: 'X', areaAcres: 1, slots: [slot, slot] })).status).toBe(400);
    expect((await t.api('get', `/disasters?farmId=${farmId}`, stranger)).status).toBe(403);
  });

  it('runs a tournament in the background', async () => {
    const entry = { cropName: 'Cotton', irrigationThreshold: 50 };
    const created = await post('/tournaments', { name: 'T', objective: 'water', areaAcres: 2, contenders: [{ name: 'a', irrigationMethod: 'flood', ...entry }, { name: 'b', irrigationMethod: 'drip', ...entry }] });
    let done = created;
    for (let i = 0; i < 50 && done.status !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      done = (await t.api('get', `/tournaments/${created._id}`, token)).body.data;
    }
    expect(done.results[0].name).toBe('b');
  });

  it('enforces drone mission states and battery', async () => {
    const drone = await post('/drones', { name: 'D', speedMs: 10, swathM: 20 });
    const mission = await post('/drone-missions', { droneId: drone._id, plotId, kind: 'health' });
    const act = (a: string) => t.api('post', `/drone-missions/${mission._id}/${a}`, token);
    expect((await act('pause')).status).toBe(409);
    expect((await act('start')).body.data.status).toBe('running');
    expect((await act('pause')).body.data.status).toBe('paused');
    expect((await act('resume')).body.data.status).toBe('running');
    expect((await act('cancel')).body.data.status).toBe('cancelled');
    const weak = await post('/drones', { name: 'W', batteryPercent: 8 });
    const second = await post('/drone-missions', { droneId: weak._id, plotId, kind: 'pest' });
    expect((await t.api('post', `/drone-missions/${second._id}/start`, token)).status).toBe(400);
  });

  it('keeps simulated soil samples apart from lab results', async () => {
    const virtual = await post('/soil-samples', { plotId, source: 'virtual' });
    expect(virtual.analysis.healthScore).not.toBeNull();
    expect((await t.api('patch', `/soil-samples/${virtual._id}`, token).send({ source: 'lab_report' })).status).toBe(400);
    const bad = await t.api('post', `/soil-samples/${virtual._id}/report`, token).attach('receipt', Buffer.from('%PDF-1.4 test'), { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(bad.status).toBe(400);
    const real = await post('/soil-samples', { plotId, source: 'manual', ph: 7, nitrogen: 100 });
    expect(real.analysis.deficiencies).toContain('nitrogen');
    const ok = await t.api('post', `/soil-samples/${real._id}/report`, token).attach('receipt', Buffer.from('%PDF-1.4 test'), { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(ok.body.data.source).toBe('lab_report');
    expect((await t.api('get', `/soil-samples/${real._id}/report`, stranger)).status).toBe(403);
  });

  it('sums emissions and steps hydroponics', async () => {
    await post('/emissions', { source: 'diesel_liter', quantity: 100 });
    const summary = (await t.api('get', `/emissions/summary?farmId=${farmId}`, token)).body.data;
    expect(summary.totalKgCo2e).toBe(268);
    expect(summary.kgCo2ePerKgProduce).toBeNull();
    const hydro = await post('/hydroponics', { name: 'H', type: 'nft', cropName: 'Lettuce', racks: 2, levels: 4, plantsPerLevel: 25, reservoirLiters: 300 });
    const stepped = (await t.api('post', `/hydroponics/${hydro._id}/step`, token).send({ days: 5 })).body.data;
    expect(stepped.day).toBe(5);
    expect(stepped.levelLiters).toBeLessThan(300);
  });
});
