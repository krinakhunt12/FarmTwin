import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers';

describe('time machine, versions, analytics and passport', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let token: string;
  let stranger: string;
  let farmId: string;
  let plotId: string;

  beforeAll(async () => {
    t = await startTestApp('history');
    token = await t.register('history@example.com');
    stranger = await t.register('history-other@example.com');
    farmId = await t.createFarm(token, 'History Farm');
    plotId = await t.createPlot(token, farmId, 'Cotton', { area: 3 });
  }, 120_000);
  afterAll(async () => t.stop());

  const post = async (path: string, body: object, status = 201) => {
    const res = await t.api('post', path, token).send({ farmId, ...body });
    expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(status);
    return res.body.data;
  };
  const get = async (path: string) => (await t.api('get', path, token)).body.data;
  const plot = async () => (await get(`/farms/${farmId}`)).plots[0];

  it('records snapshots and replays them without changing the farm', async () => {
    await post('/timeline/snapshot', { label: 'start' });
    const before = await plot();
    const timeline = await get(`/timeline?farmId=${farmId}`);
    expect(timeline.snapshots[0].plots[0].cropName).toBe('Cotton');
    const compare = await get(`/timeline/compare?farmId=${farmId}&mode=season`);
    expect(compare.current.from > compare.previous.from).toBe(true);
    expect(await plot()).toEqual(before);
    expect((await t.api('get', `/timeline?farmId=${farmId}`, stranger)).status).toBe(403);
  });

  it('keeps experiment branches isolated until a change is merged', async () => {
    const original = await post('/versions', { name: 'Original' });
    const experiment = await post('/versions', { name: 'Drip wheat', branch: 'Experiment', fromVersionId: original._id, edits: [{ plotId, field: 'cropName', value: 'Wheat' }] });
    expect((await plot()).cropName).toBe('Cotton');
    const diff = await get(`/versions/compare?farmId=${farmId}&a=live&b=${experiment._id}`);
    expect(diff.changes).toMatchObject([{ field: 'cropName', from: 'Cotton', to: 'Wheat' }]);
    await post(`/versions/${experiment._id}/merge`, { picks: [{ plotId, field: 'cropName' }] }, 200);
    expect((await plot()).cropName).toBe('Wheat');
    await post(`/versions/${original._id}/restore`, {}, 200);
    expect((await plot()).cropName).toBe('Cotton');
    const versions = await get(`/versions?farmId=${farmId}`);
    expect(versions.filter((v: { branch: string }) => v.branch === 'Backups')).toHaveLength(2);
  });

  it('refuses a restore that would not fit the farm and writes nothing', async () => {
    const big = await post('/versions', { name: 'Too big', branch: 'Experiment', edits: [{ plotId, field: 'area', value: 50 }] });
    const res = await t.api('post', `/versions/${big._id}/restore`, token).send({});
    expect(res.status).toBe(400);
    expect((await plot()).area).toBe(3);
  });

  it('scores risks with stated evidence and keeps one record per day', async () => {
    await get(`/risks?farmId=${farmId}`);
    const data = await get(`/risks?farmId=${farmId}`);
    expect(data.risks).toHaveLength(8);
    expect(data.history).toHaveLength(1);
  });

  it('benchmarks own farms and withholds small community samples', async () => {
    const data = await get('/benchmarks');
    expect(data.farms[0].yieldPerAcre).toBeGreaterThan(0);
    expect(data.community).toBeNull();
  });

  it('evaluates only real observations', async () => {
    const empty = await t.api('post', '/evaluations', token).send({ farmId, name: 'none' });
    expect(empty.status).toBe(400);
    await post('/harvests', { plotId, harvestDate: new Date().toISOString(), actualYieldKg: 1500 });
    const run = await post('/evaluations', { name: 'after harvest' });
    expect(run.datasetKind).toBe('observed');
    expect(run.results[1].metrics.n).toBe(1);
  });

  it('publishes a passport without private fields and detects tampering', async () => {
    const passport = await post('/passports', { title: 'Season record' });
    const open = () => request(t.app).get(`/api/v1/public/passports/${passport.token}`);
    const res = await open();
    expect(res.body.data.verified).toBe(true);
    expect(JSON.stringify(res.body.data)).not.toMatch(/ownerId|history@example|coordinates/);
    expect((await t.api('get', `/passports/${passport._id}/pdf`, token)).headers['content-type']).toContain('pdf');
    await mongoose.connection.collection('farmpassports').updateOne({ title: 'Season record' }, { $set: { 'data.farm.areaAcres': 999 } });
    expect((await open()).body.data.verified).toBe(false);
    await post(`/passports/${passport._id}/revoke`, {}, 200);
    expect((await open()).status).toBe(404);
  });
});
