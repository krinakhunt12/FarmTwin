import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../app';

/** A single-node replica set, so transactional code paths really run. */
export async function startTestApp(dbName: string) {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(dbName));
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  const app = createApp();
  const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string) =>
    request(app)[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token}` });
  const register = async (email: string) => {
    const res = await request(app).post('/api/v1/auth/register').send({ name: 'Test User', email, password: 'Password123' });
    return res.body.data.accessToken as string;
  };
  const createFarm = async (token: string, name = 'Test Twin') =>
    (await api('post', '/farms', token).send({ name, location: 'Rajkot', totalArea: 10, waterTankCapacityLiters: 100000 })).body.data._id as string;
  const createPlot = async (token: string, farmId: string, cropName: string, extra: object = {}) =>
    (await api('post', `/farms/${farmId}/plots`, token).send({ name: `${cropName} plot`, cropName, area: 2, gridX: 0, gridY: 0, ...extra })).body.data._id as string;
  const stop = async () => {
    await mongoose.disconnect();
    await mongo.stop();
  };
  return { app, api, register, createFarm, createPlot, stop };
}
