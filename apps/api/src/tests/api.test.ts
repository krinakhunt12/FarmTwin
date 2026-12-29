import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../app';
import { runDemoSeedIfEmpty } from '../seed/seed';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;
let farmerToken = '';
let otherToken = '';
let adminToken = '';
let createdFarmId = '';
let createdPlotId = '';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('farmtwin-test'));
  await runDemoSeedIfEmpty();
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

describe('FarmTwin REST API integration', () => {
  it('registers users and enforces password validation', async () => {
    const bad = await request(app).post('/api/v1/auth/register').send({
      name: 'Short',
      email: 'weak@test.com',
      password: '123',
    });
    expect(bad.status).toBe(400);

    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Test Farmer One',
      email: 'farmer1@test.com',
      password: 'Password123',
      role: 'farmer',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.accessToken).toBeTruthy();
    farmerToken = res.body.data.accessToken;

    const other = await request(app).post('/api/v1/auth/register').send({
      name: 'Other Farmer',
      email: 'farmer2@test.com',
      password: 'Password123',
      role: 'farmer',
    });
    expect(other.status).toBe(201);
    otherToken = other.body.data.accessToken;

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@farmtwin.demo',
      password: 'FarmTwin@2026',
    });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.data.accessToken;
  });

  it('creates a farm and enforces strict ownership isolation', async () => {
    const createRes = await request(app)
      .post('/api/v1/farms')
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({
        name: 'Kutch Solar Twin',
        location: 'Bhuj, Gujarat',
        totalArea: 10,
        areaUnit: 'bigha',
        bighaToAcre: 0.4,
        soilType: 'sandy_loam',
        irrigationMethod: 'drip',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.areaInAcres).toBe(4);
    createdFarmId = createRes.body.data._id;

    // Another farmer must be blocked
    const forbidden = await request(app)
      .get(`/api/v1/farms/${createdFarmId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(forbidden.status).toBe(403);

    // Owner succeeds
    const ok = await request(app)
      .get(`/api/v1/farms/${createdFarmId}`)
      .set('Authorization', `Bearer ${farmerToken}`);
    expect(ok.status).toBe(200);
  });

  it('creates plots, runs a simulation tick, and previews what-if scenarios without mutating live farm', async () => {
    const plotRes = await request(app)
      .post(`/api/v1/farms/${createdFarmId}/plots`)
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({
        name: 'Plot Alpha',
        cropName: 'Groundnut',
        area: 2,
        areaUnit: 'acre',
        gridX: 0,
        gridY: 0,
        gridW: 2,
        gridH: 2,
      });
    expect(plotRes.status).toBe(201);
    createdPlotId = plotRes.body.data._id;

    const tickRes = await request(app)
      .post('/api/v1/simulations/tick')
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({ farmId: createdFarmId });
    expect(tickRes.status).toBe(200);
    expect(tickRes.body.data.simulated).toBe(true);

    const preview = await request(app)
      .post('/api/v1/scenarios/preview')
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({
        farmId: createdFarmId,
        plotId: createdPlotId,
        parameters: {
          rainfallChangePercent: -30,
          temperatureDeltaC: 4,
          irrigationChangePercent: -10,
          cropOverride: 'Cumin',
          droughtDays: 12,
        },
      });
    expect(preview.status).toBe(200);
    expect(preview.body.data.baseline.cropName).toBe('Groundnut');
    expect(preview.body.data.modified.cropName).toBe('Cumin');
  });

  it('triggers manual irrigation, records expenses, and exports CSV/PDF reports', async () => {
    const irr = await request(app)
      .post('/api/v1/irrigation/trigger')
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({
        farmId: createdFarmId,
        plotId: createdPlotId,
        method: 'drip',
        volumeLiters: 5000,
        durationMinutes: 30,
      });
    expect(irr.status).toBe(201);

    const exp = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${farmerToken}`)
      .send({
        farmId: createdFarmId,
        category: 'seeds',
        amount: 9200,
        date: new Date().toISOString(),
        description: 'Groundnut seeds',
      });
    expect(exp.status).toBe(201);

    const csv = await request(app)
      .get(`/api/v1/reports/export/${createdFarmId}?type=expenses&format=csv`)
      .set('Authorization', `Bearer ${farmerToken}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('seeds');

    const pdf = await request(app)
      .get(`/api/v1/reports/export/${createdFarmId}?type=farm_health&format=pdf`)
      .set('Authorization', `Bearer ${farmerToken}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('enforces RBAC on admin endpoints and exposes 14+ crops publicly', async () => {
    const crops = await request(app).get('/api/v1/crops');
    expect(crops.status).toBe(200);
    expect(crops.body.data.length).toBeGreaterThanOrEqual(14);

    const blocked = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${farmerToken}`);
    expect(blocked.status).toBe(403);

    const allowed = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.data.counts.farms).toBeGreaterThanOrEqual(4);
  });
});
