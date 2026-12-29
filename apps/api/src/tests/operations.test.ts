import { sendOperationReminders } from '../modules/reminders';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers';

let t: Awaited<ReturnType<typeof startTestApp>>;
let owner = '';
let other = '';
let farmId = '';
let plotId = '';

beforeAll(async () => {
  t = await startTestApp('farmtwin-ops');
  owner = await t.register('ops@test.com');
  other = await t.register('other@test.com');
  farmId = await t.createFarm(owner);
  plotId = await t.createPlot(owner, farmId, 'Wheat');
}, 120_000);
afterAll(() => t.stop());

const expenses = async () => (await t.api('get', `/expenses?farmId=${farmId}`, owner)).body.data.totalAmount as number;

describe('inventory and tasks', () => {
  let itemId = '';

  it('tracks stock, records the purchase and never goes negative', async () => {
    const item = await t.api('post', '/inventory', owner).send({ farmId, name: 'Urea', category: 'fertilizer', reorderLevel: 10, quantity: 999 });
    expect(item.status).toBe(201);
    expect(item.body.data.quantity).toBe(0); // quantity only changes through movements
    itemId = item.body.data._id;
    const before = await expenses();
    await t.api('post', `/inventory/${itemId}/movements`, owner).send({ type: 'in', quantity: 50, unitCost: 8, recordExpense: true });
    expect(await expenses()).toBe(before + 400);
    const over = await t.api('post', `/inventory/${itemId}/movements`, owner).send({ type: 'out', quantity: 51 });
    expect(over.status).toBe(409);
  });

  it('allows only one of two competing withdrawals', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => t.api('post', `/inventory/${itemId}/movements`, owner).send({ type: 'out', quantity: 30 })));
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await t.api('get', `/inventory/${itemId}`, owner)).body.data.quantity).toBe(20);
  });

  it('consumes supplies on completion and creates the next recurring task', async () => {
    const task = await t.api('post', '/tasks', owner).send({ farmId, title: 'Top dress', dueDate: '2027-01-10', recurrence: 'weekly', consumables: [{ itemId, quantity: 5 }] });
    const done = await t.api('patch', `/tasks/${task.body.data._id}`, owner).send({ status: 'done' });
    expect(done.status).toBe(200);
    expect((await t.api('get', `/inventory/${itemId}`, owner)).body.data.quantity).toBe(15);
    const open = (await t.api('get', `/tasks?farmId=${farmId}&status=todo`, owner)).body.data;
    expect(open.map((x: { dueDate: string }) => x.dueDate.slice(0, 10))).toEqual(['2027-01-17']);
  });

  it('blocks completion when stock is short', async () => {
    const task = await t.api('post', '/tasks', owner).send({ farmId, title: 'Too much', dueDate: '2027-01-12', consumables: [{ itemId, quantity: 500 }] });
    const res = await t.api('patch', `/tasks/${task.body.data._id}`, owner).send({ status: 'done' });
    expect(res.status).toBe(409);
    expect((await t.api('get', `/tasks/${task.body.data._id}`, owner)).body.data.status).toBe('todo');
  });
});

describe('access control', () => {
  it('hides farm records from strangers and rejects cross-farm references', async () => {
    expect((await t.api('get', `/inventory?farmId=${farmId}`, other)).status).toBe(403);
    const otherFarm = await t.createFarm(other, 'Other');
    const res = await t.api('post', '/harvests', other).send({ farmId: otherFarm, plotId, harvestDate: '2027-01-01', actualYieldKg: 1 });
    expect(res.status).toBe(400);
  });

  it('hides wages and phone numbers from viewers', async () => {
    await t.api('post', '/workers', owner).send({ farmId, name: 'Meena', phone: '999', dailyWage: 400 });
    await t.api('post', `/farms/${farmId}/shares`, owner).send({ email: 'other@test.com', permission: 'view' });
    const seen = (await t.api('get', `/workers?farmId=${farmId}`, other)).body.data[0];
    expect(seen.name).toBe('Meena');
    expect(seen.phone).toBeUndefined();
    expect(seen.dailyWage).toBeUndefined();
    expect((await t.api('post', '/workers', other).send({ farmId, name: 'Nope' })).status).toBe(403);
  });

  it('posts wages to expenses exactly once', async () => {
    const worker = (await t.api('get', `/workers?farmId=${farmId}`, owner)).body.data[0];
    await t.api('post', '/attendance', owner).send({ farmId, workerId: worker._id, date: '2027-01-05', status: 'present' });
    const dup = await t.api('post', '/attendance', owner).send({ farmId, workerId: worker._id, date: '2027-01-05', status: 'half' });
    expect(dup.status).toBe(409);
    const before = await expenses();
    expect((await t.api('post', '/attendance/post-wages', owner).send({ farmId })).body.data.total).toBe(400);
    expect((await t.api('post', '/attendance/post-wages', owner).send({ farmId })).body.data.total).toBe(0);
    expect(await expenses()).toBe(before + 400);
  });
});

describe('equipment, reservoirs, harvest', () => {
  it('computes depreciation and turns repair costs into expenses', async () => {
    const eq = await t.api('post', '/equipment', owner).send({ farmId, name: 'Pump', type: 'water_pump', purchaseCost: 50000, purchaseDate: '2024-01-01', serviceIntervalDays: 30, lastServiceDate: '2025-01-01' });
    expect(eq.body.data.service.overdue).toBe(true);
    expect(eq.body.data.depreciation.bookValue).toBeLessThan(50000);
    const before = await expenses();
    await t.api('post', '/equipment-logs', owner).send({ farmId, equipmentId: eq.body.data._id, kind: 'repair', cost: 1200 });
    expect(await expenses()).toBe(before + 1200);
  });

  it('runs the reservoir water balance without going below zero', async () => {
    const r = await t.api('post', '/reservoirs', owner).send({ farmId, name: 'Pond', capacityLiters: 10000, levelLiters: 3000, allocations: [{ plotId, percent: 100 }] });
    const forecast = await t.api('get', `/reservoirs/${r.body.data._id}/forecast?demandLiters=2000&days=5`, owner);
    expect(forecast.body.data.shortageInDays).toBe(2);
    const step = await t.api('post', `/reservoirs/${r.body.data._id}/step`, owner).send({ demandLiters: 5000 });
    expect(step.body.data.reservoir.levelLiters).toBe(0);
    expect(step.body.data.result.shortfall).toBe(2000);
    expect((await t.api('post', '/reservoirs', owner).send({ farmId, name: 'Bad', capacityLiters: 10, levelLiters: 20 })).status).toBe(400);
  });

  it('records a harvest against the earlier estimate and stocks the produce', async () => {
    const h = await t.api('post', '/harvests', owner).send({ farmId, plotId, harvestDate: '2027-02-01', actualYieldKg: 3000, addToInventory: true });
    expect(h.body.data.estimatedYieldKg).toBeGreaterThan(0);
    const accuracy = (await t.api('get', `/harvests/accuracy?farmId=${farmId}`, owner)).body.data;
    expect(accuracy.metrics.n).toBe(1);
    const stock = (await t.api('get', `/inventory?farmId=${farmId}&category=harvest`, owner)).body.data;
    expect(stock[0].quantity).toBe(3000);
    expect((await t.api('get', `/harvests/plan?farmId=${farmId}`, owner)).body.data[0].labourPersonDays).toBeGreaterThan(0);
  });

  it('removes module records with the farm', async () => {
    expect((await t.api('delete', `/farms/${farmId}`, owner)).status).toBe(200);
    const mongoose = (await import('mongoose')).default;
    for (const name of ['InventoryItem', 'FarmTask', 'Worker', 'WaterReservoir', 'HarvestRecord', 'Equipment']) {
      expect(await mongoose.models[name].countDocuments({ farmId })).toBe(0);
    }
  });

  it('reminds the owner once about low stock and overdue service', async () => {
    const token = await t.register('reminder@example.com');
    const farmId = await t.createFarm(token, 'Reminder Farm');
    await t.api('post', '/inventory', token).send({ farmId, name: 'Seed', category: 'seed', reorderLevel: 5 });
    await t.api('post', '/equipment', token).send({ farmId, name: 'Pump', type: 'water_pump', serviceIntervalDays: 30, lastServiceDate: '2020-01-01' });
    await sendOperationReminders();
    await sendOperationReminders();
    const list = (await t.api('get', `/notifications?farmId=${farmId}`, token)).body.data;
    expect(list.items.map((n: { type: string }) => n.type).sort()).toEqual(['equipment_service', 'low_stock']);
  });
});
