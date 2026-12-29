import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as connect, type Socket } from 'socket.io-client';
import { findCropProfile } from '@farmtwin/simulation-engine';
import { createApp } from '../app';
import { generateRecurringExpenses } from '../jobs/scheduler';
import { Expense, FarmPlot, Notification, SensorReading } from '../models';
import { runDemoSeedIfEmpty } from '../seed/seed';
import { raiseAlert } from '../services/alerts.service';
import { REPORT_TYPES } from '../services/report.service';
import { initSocketServer } from '../sockets';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;
let server: http.Server;
let owner = { token: '', id: '' };
let stranger = { token: '', id: '' };
let expert = { token: '', id: '' };
let admin = { token: '', id: '' };
let farmId = '';
let dryPlot = '';
let wetPlot = '';

const auth = (who: { token: string }) => ({ Authorization: `Bearer ${who.token}` });
const login = async (email: string, password = 'FarmTwin@2026') => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { token: res.body.data.accessToken as string, id: res.body.data.user.id as string };
};
const register = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/register').send({ name: 'Test User', email, password: 'Password123' });
  return { token: res.body.data.accessToken as string, id: res.body.data.user.id as string };
};
const addPlot = async (name: string, cropName: string, soilMoisture: number) => {
  const res = await request(app).post(`/api/v1/farms/${farmId}/plots`).set(auth(owner))
    .send({ name, cropName, area: 2, gridX: 0, gridY: 0, soilMoisture });
  expect(res.status).toBe(201);
  return res.body.data._id as string;
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('farmtwin-platform'));
  await runDemoSeedIfEmpty();
  app = createApp();
  server = http.createServer(app);
  initSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));

  owner = await register('owner@test.com');
  stranger = await register('stranger@test.com');
  expert = await login('expert@farmtwin.demo');
  admin = await login('admin@farmtwin.demo');
  const farm = await request(app).post('/api/v1/farms').set(auth(owner)).send({
    name: 'Test Twin', location: 'Rajkot', totalArea: 5, waterTankCapacityLiters: 400000,
  });
  farmId = farm.body.data._id;
  dryPlot = await addPlot('Dry', 'Groundnut', 30);
  wetPlot = await addPlot('Wet', 'Cotton', 70);
});

afterAll(async () => {
  server.close();
  await mongoose.disconnect();
  await mongo.stop();
});

describe('sessions', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'owner@test.com', password: 'Password123' });
    const first = res.headers['set-cookie'];
    const second = await request(app).post('/api/v1/auth/refresh').set('Cookie', first);
    expect(second.status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', first)).status).toBe(401);
    const afterReuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', second.headers['set-cookie']);
    expect(afterReuse.status).toBe(401);
  });

  it('rejects cookie requests from an untrusted origin', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });
});

describe('plots and simulation', () => {
  it('refuses plots that exceed the farm area', async () => {
    const res = await request(app).post(`/api/v1/farms/${farmId}/plots`).set(auth(owner))
      .send({ name: 'Too big', cropName: 'Wheat', area: 4, gridX: 0, gridY: 0 });
    expect(res.status).toBe(400);
  });

  it('keeps separate moisture per plot and lets irrigation persist through a tick', async () => {
    await request(app).post('/api/v1/simulations/tick').set(auth(owner)).send({ farmId });
    const before = await FarmPlot.findById(dryPlot);
    const wet = await FarmPlot.findById(wetPlot);
    expect(wet!.soilMoisture - before!.soilMoisture).toBeGreaterThan(25);

    const irrigated = await request(app).post('/api/v1/irrigation/trigger').set(auth(owner))
      .send({ farmId, plotId: dryPlot, method: 'drip', volumeLiters: 80000, durationMinutes: 60 });
    expect(irrigated.status).toBe(201);
    await request(app).post('/api/v1/simulations/tick').set(auth(owner)).send({ farmId });
    const after = await FarmPlot.findById(dryPlot);
    expect(after!.soilMoisture).toBeGreaterThan(before!.soilMoisture + 5);
  });

  it('advances crop growth and stores time-series readings', async () => {
    const start = (await FarmPlot.findById(dryPlot))!.growthPercent;
    for (let i = 0; i < 3; i++) {
      await request(app).post('/api/v1/simulations/tick').set(auth(owner)).send({ farmId });
    }
    expect((await FarmPlot.findById(dryPlot))!.growthPercent).toBeGreaterThan(start);
    expect(await SensorReading.countDocuments({ farmId })).toBeGreaterThanOrEqual(5);
    const info = await mongoose.connection.db!.listCollections({ name: 'sensorreadings' }).toArray();
    expect(info[0].type).toBe('timeseries');
  });

  it('confines a sensor fault to that sensor', async () => {
    const list = await request(app).get(`/api/v1/sensors?farmId=${farmId}`).set(auth(owner));
    const probe = list.body.data.find((s: { type: string }) => s.type === 'soil_moisture');
    await request(app).patch(`/api/v1/sensors/${probe._id}`).set(auth(owner)).send({ faultInjection: true });
    const tick = await request(app).post('/api/v1/simulations/tick').set(auth(owner)).send({ farmId });
    expect(tick.body.data.soilMoisture).toBeLessThanOrEqual(98);
    const after = await request(app).get(`/api/v1/sensors?farmId=${farmId}`).set(auth(owner));
    expect(after.body.data.find((s: { _id: string }) => s._id === probe._id).status).toBe('faulty');
    expect(await Notification.exists({ farmId, type: 'sensor_malfunction' })).toBeTruthy();
  });

  it('applies administrator crop edits to the calculations', async () => {
    const crops = await request(app).get('/api/v1/crops?search=Wheat');
    await request(app).patch(`/api/v1/crops/${crops.body.data[0]._id}`).set(auth(admin))
      .send({ baselineYieldKgPerAcre: 4321 });
    expect(findCropProfile('Wheat').baselineYieldKgPerAcre).toBe(4321);
  });
});

describe('scenarios, money and alerts', () => {
  it('saves a scenario without changing the live farm', async () => {
    const before = await FarmPlot.find({ farmId }).lean();
    const res = await request(app).post('/api/v1/scenarios').set(auth(owner))
      .send({ farmId, name: 'Heat', parameters: { temperatureDeltaC: 5, cropOverride: 'Cumin' } });
    expect(res.status).toBe(201);
    expect(await FarmPlot.find({ farmId }).lean()).toEqual(before);
  });

  it('computes ROI and break-even, and never lets an expense move to another farm', async () => {
    const made = await request(app).post('/api/v1/expenses').set(auth(owner)).send({
      farmId, category: 'seeds', amount: 1000, date: new Date().toISOString(), description: 'Seed',
    });
    const summary = await request(app).get(`/api/v1/expenses/summary/${farmId}`).set(auth(owner));
    const s = summary.body.data;
    expect(s.roiPercent).toBeCloseTo(((s.estimatedRevenue - 1000) / 1000) * 100, 0);
    expect(s.breakEvenPricePerKg).toBeCloseTo(1000 / s.totalYieldKg, 1);

    const farms = await request(app).get('/api/v1/farms').set(auth(admin));
    const foreign = farms.body.data.find((f: { _id: string }) => f._id !== farmId)._id;
    await request(app).patch(`/api/v1/expenses/${made.body.data._id}`).set(auth(owner))
      .send({ farmId: foreign, amount: 1200 });
    const stored = await Expense.findById(made.body.data._id);
    expect(stored!.farmId.toString()).toBe(farmId);
    expect(stored!.amount).toBe(1200);
  });

  it('generates recurring expenses once per elapsed interval', async () => {
    await request(app).post('/api/v1/expenses').set(auth(owner)).send({
      farmId, category: 'labour', amount: 500, date: new Date(Date.now() - 15 * 86400000).toISOString(),
      description: 'Weekly labour', isRecurring: true, recurringInterval: 'weekly',
    });
    expect(await generateRecurringExpenses()).toBe(2);
    expect(await generateRecurringExpenses()).toBe(0);
  });

  it('suppresses duplicate alerts during the cooldown', async () => {
    const alert = { userId: owner.id, farmId, type: 'high_temperature' as const, severity: 'warning' as const, title: 'Hot', message: 'Hot' };
    expect(await raiseAlert(alert)).toBeTruthy();
    expect(await raiseAlert(alert)).toBeNull();
  });
});

describe('authorization and sharing', () => {
  it('grants access only after an explicit share and removes it on revoke', async () => {
    expect((await request(app).get(`/api/v1/farms/${farmId}`).set(auth(expert))).status).toBe(403);
    const share = await request(app).post(`/api/v1/farms/${farmId}/shares`).set(auth(owner))
      .send({ email: 'expert@farmtwin.demo', permission: 'view' });
    expect(share.status).toBe(201);
    expect((await request(app).get(`/api/v1/farms/${farmId}`).set(auth(expert))).status).toBe(200);

    const advice = { farmId, title: 'Mulch', explanation: 'Mulch to cut evaporation.', suggestedAction: 'Add mulch' };
    expect((await request(app).post('/api/v1/recommendations').set(auth(expert)).send(advice)).status).toBe(403);
    await request(app).post(`/api/v1/farms/${farmId}/shares`).set(auth(owner))
      .send({ email: 'expert@farmtwin.demo', permission: 'comment' });
    expect((await request(app).post('/api/v1/recommendations').set(auth(expert)).send(advice)).status).toBe(201);
    expect((await request(app).delete(`/api/v1/farms/${farmId}`).set(auth(expert))).status).toBe(403);

    await request(app).delete(`/api/v1/farms/${farmId}/shares/${expert.id}`).set(auth(owner));
    expect((await request(app).get(`/api/v1/farms/${farmId}`).set(auth(expert))).status).toBe(403);
  });

  it('only lets authorised users join a farm socket room', async () => {
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;
    const join = (token: string) =>
      new Promise<{ ok: boolean }>((resolve, reject) => {
        const socket: Socket = connect(url, { auth: { token }, transports: ['websocket'] });
        socket.on('connect_error', (err) => { socket.close(); reject(err); });
        socket.on('connect', () => socket.emit('farm:join', farmId, (ack: { ok: boolean }) => { socket.close(); resolve(ack); }));
      });
    await expect(join(owner.token)).resolves.toMatchObject({ ok: true });
    await expect(join(stranger.token)).resolves.toMatchObject({ ok: false });
    await expect(join('not-a-token')).rejects.toThrow();
  });

  it('locks out a deactivated account immediately', async () => {
    await request(app).patch(`/api/v1/admin/users/${stranger.id}`).set(auth(admin)).send({ isActive: false });
    expect((await request(app).get('/api/v1/farms').set(auth(stranger))).status).toBe(401);
  });
});

describe('reports', () => {
  it('exports every report type as CSV and PDF', async () => {
    for (const type of REPORT_TYPES) {
      for (const format of ['csv', 'pdf']) {
        const res = await request(app).get(`/api/v1/reports/export/${farmId}?type=${type}&format=${format}`).set(auth(owner));
        expect(res.status, `${type}.${format}`).toBe(200);
      }
    }
    const bad = await request(app).get(`/api/v1/reports/export/${farmId}?type=nope`).set(auth(owner));
    expect(bad.status).toBe(400);
  });
});
