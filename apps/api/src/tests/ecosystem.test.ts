import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { integrations } from '../config/env';
import { startTestApp } from './helpers';

describe('maps, market, sharing, community, marketplace and learning', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let owner: string;
  let other: string;
  let third: string;
  let farmId: string;
  let plotId: string;

  beforeAll(async () => {
    t = await startTestApp('ecosystem');
    owner = await t.register('eco@example.com');
    other = await t.register('eco-other@example.com');
    third = await t.register('eco-third@example.com');
    farmId = await t.createFarm(owner, 'Eco Farm');
    plotId = await t.createPlot(owner, farmId, 'Cotton');
  }, 120_000);
  afterAll(async () => t.stop());

  const call = async (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string, body?: object, status?: number) => {
    const res = await t.api(method, path, token).send(body);
    if (status) expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(status);
    return res.body.data;
  };
  const put = async (path: string, token: string, body: object) => (await request(t.app).put(`/api/v1${path}`).set({ Authorization: `Bearer ${token}` }).send(body));

  const square = [[[70.8, 22.3], [70.801, 22.3], [70.801, 22.301], [70.8, 22.301], [70.8, 22.3]]];

  it('stores GeoJSON with a computed area and rejects crossed shapes', async () => {
    const saved = await call('post', '/geo-features', owner, { farmId, kind: 'boundary', name: 'Edge', geometry: { type: 'Polygon', coordinates: square } }, 201);
    expect(saved.areaM2).toBeGreaterThan(11000);
    expect(saved.areaM2).toBeLessThan(12500);
    const crossed = [[[70.8, 22.3], [70.801, 22.301], [70.801, 22.3], [70.8, 22.301], [70.8, 22.3]]];
    await call('post', '/geo-features', owner, { farmId, kind: 'plot', name: 'Bad', geometry: { type: 'Polygon', coordinates: crossed } }, 400);
    const exported = (await t.api('get', `/geo-features/export?farmId=${farmId}`, owner)).body;
    expect(exported.features).toHaveLength(1);
    expect(await call('post', '/geo-features/import', owner, { farmId, collection: exported }, 201)).toEqual({ imported: 1 });
  });

  it('keeps manual prices, fires alerts and never fabricates a live feed', async () => {
    await call('post', '/price-alerts', owner, { farmId, commodity: 'Cotton', targetPrice: 7000, direction: 'above' }, 201);
    await call('post', '/market-prices', owner, { farmId, commodity: 'Cotton', market: 'Rajkot', minPrice: 9000, maxPrice: 8000, modalPrice: 8500 }, 400);
    const price = await call('post', '/market-prices', owner, { farmId, commodity: 'Cotton', market: 'Rajkot', minPrice: 6800, maxPrice: 7600, modalPrice: 7200 }, 201);
    expect(price.source).toBe('manual');
    const [alert] = await call('get', `/price-alerts?farmId=${farmId}`, owner);
    expect(alert.triggeredAt).toBeTruthy();
    await call('post', '/market-prices/import', owner, { farmId, commodity: 'Cotton' }, 503);
    expect((await call('get', `/market-prices/analysis?farmId=${farmId}`, owner)).analysis.averageModal).toBe(7200);
  });

  it('lists schemes without invented eligibility and blocks non-admin edits', async () => {
    const schemes = await call('get', '/schemes?state=Gujarat', owner);
    expect(schemes.length).toBeGreaterThan(5);
    expect(schemes.every((s: { eligibility: string[] }) => s.eligibility.length === 0)).toBe(true);
    await call('post', '/schemes', owner, { slug: 'x1', name: 'Fake', category: 'training', url: 'https://example.com' }, 403);
  });

  it('enforces invitation identity, permission level and link revocation', async () => {
    const invite = await call('post', '/collaboration/invitations', owner, { farmId, email: 'eco-other@example.com', permission: 'view' }, 201);
    await call('post', `/collaboration/invitations/${invite._id}/accept`, third, {}, 404);
    await call('post', `/collaboration/invitations/${invite._id}/accept`, other, {}, 200);
    await call('get', `/collaboration?farmId=${farmId}`, other, undefined, 200);
    await call('post', '/collaboration/comments', other, { farmId, body: 'hi' }, 403);
    await call('post', '/collaboration/links', other, { farmId, label: 'mine' }, 403);
    const link = await call('post', '/collaboration/links', owner, { farmId, label: 'Advisor', plotIds: [plotId] }, 201);
    const open = () => request(t.app).get(`/api/v1/public/shares/${link.token}`);
    expect((await open()).body.data.plots).toHaveLength(1);
    await call('delete', `/collaboration/links/${link._id}`, owner, undefined, 200);
    expect((await open()).status).toBe(404);
  });

  it('respects community privacy and hides repeatedly reported posts', async () => {
    const post = await call('post', '/community/posts', owner, { title: 'My drip trial', body: 'Saved water in simulation.' }, 201);
    const count = async (token: string) => (await call('get', '/community/posts', token)).length;
    expect(await count(other)).toBe(1);
    await put('/community/profile', owner, { visibility: 'private', allowMessages: 'none' });
    expect(await count(other)).toBe(0);
    await put('/community/profile', owner, { visibility: 'public', allowMessages: 'none' });
    await call('post', `/community/messages/${post.authorId}`, other, { body: 'hello' }, 403);
    const extra = await t.register('eco-fourth@example.com');
    for (const reporter of [other, third, extra]) await call('post', '/community/reports', reporter, { targetType: 'post', targetId: post._id, reason: 'spam' }, 201);
    expect(await count(other)).toBe(0);
  });

  it('sells without overselling, refuses restricted goods and processes a webhook once', async () => {
    await put('/marketplace/seller', owner, { shopName: 'Eco Shop' });
    await call('post', '/marketplace/products', owner, { title: 'Strong pesticide', category: 'gardening', priceInr: 10, stock: 1 }, 400);
    const product = await call('post', '/marketplace/products', owner, { title: 'Drip kit', category: 'irrigation', priceInr: 500, stock: 1 }, 201);
    for (const buyer of [other, third]) expect((await put(`/marketplace/cart/${product._id}`, buyer, { qty: 1 })).status).toBe(200);
    const checkouts = await Promise.all([other, third].map((b) => t.api('post', '/marketplace/checkout', b).send({ address: 'Village road, Rajkot' })));
    expect(checkouts.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = checkouts[0].status === 201 ? other : third;
    const order = checkouts.find((r) => r.status === 201)!.body.data[0];

    Object.assign(integrations, { razorpayWebhookSecret: 'test-secret' });
    const { Payment } = await import('../modules/marketplace');
    await Payment.create({ orderId: order._id, providerOrderId: 'order_x', amountInr: 500, provider: 'razorpay_test', status: 'created' });
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_x', amount: 50000 } } } });
    const hook = (signature: string) => request(t.app).post('/api/v1/marketplace/webhook').set({ 'Content-Type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': 'evt_1' }).send(body);
    expect((await hook('bad')).status).toBe(401);
    const good = crypto.createHmac('sha256', 'test-secret').update(body).digest('hex');
    expect((await hook(good)).body.data).toEqual({ received: true });
    expect((await hook(good)).body.data).toEqual({ duplicate: true });
    expect((await call('get', '/marketplace/orders', winner))[0].status).toBe('paid');
  });

  it('awards achievements from records and hides quiz answers', async () => {
    const data = await call('get', '/learning', owner);
    expect(data.achievements.find((a: { key: string }) => a.key === 'first_farm').earnedAt).toBeTruthy();
    expect(data.quiz[0].answer).toBeUndefined();
    expect((await call('post', '/learning/quiz/q1', owner, { answer: 1 })).correct).toBe(true);
    expect((await call('get', '/learning', owner)).xp).toBe(120);
  });

  it('applies offline work once and reports a conflict instead of overwriting', async () => {
    const task = await call('post', '/tasks', owner, { farmId, title: 'Check drip lines', dueDate: '2027-01-05' }, 201);
    const stale = { clientId: 'client-op-0001', type: 'task.status', payload: { taskId: task._id, status: 'done', baseUpdatedAt: '2020-01-01T00:00:00.000Z' } };
    const expense = { clientId: 'client-op-0002', type: 'expense.create', payload: { farmId, amount: 250, category: 'other', date: '2026-12-28', description: 'Twine' } };
    const first = await call('post', '/sync', owner, { operations: [stale, expense] }, 200);
    expect(first.map((r: { status: string }) => r.status)).toEqual(['conflict', 'applied']);
    const again = await call('post', '/sync', owner, { operations: [expense] }, 200);
    expect(again[0]).toMatchObject({ status: 'applied', recordId: first[1].recordId });
    const { Expense } = await import('../models');
    expect(await Expense.countDocuments({ farmId, description: 'Twine' })).toBe(1);
    const mine = { ...stale, payload: { ...stale.payload, baseUpdatedAt: first[0].server.updatedAt } };
    expect((await call('post', '/sync', owner, { operations: [mine] }, 200))[0].status).toBe('applied');
    const foreign = await call('post', '/sync', third, { operations: [{ ...expense, clientId: 'client-op-0003' }] }, 200);
    expect(foreign[0].status).toBe('error');
  });
});
