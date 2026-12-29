import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseVoiceCommand } from '@farmtwin/simulation-engine';
import { startTestApp } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('copilot, voice and disease checks', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let token: string;
  let stranger: string;
  let farmId: string;
  let plotId: string;

  beforeAll(async () => {
    t = await startTestApp('assistant');
    token = await t.register('ai@example.com');
    stranger = await t.register('ai-other@example.com');
    farmId = await t.createFarm(token, 'AI Farm');
    plotId = await t.createPlot(token, farmId, 'Cotton', { soilMoisture: 20 });
  }, 120_000);
  afterAll(async () => t.stop());

  const chat = async (content: string, extra: object = {}) => {
    const res = await t.api('post', '/copilot/chat', token).send({ farmId, content, ...extra });
    expect(res.status).toBe(200);
    const done = /event: done\ndata: (.*)/.exec(res.text);
    return JSON.parse(done![1]);
  };

  it('answers from farm data, saves history and keeps it private', async () => {
    const reply = await chat('Generate an irrigation plan for my farm');
    expect(reply.provider).toBe('built-in');
    expect(reply.content).toContain('Cotton');
    expect(reply.actions[0].action.type).toBe('schedule_irrigation');
    const [conversation] = (await t.api('get', `/copilot/conversations?farmId=${farmId}`, token)).body.data;
    expect((await t.api('get', `/copilot/conversations/${conversation._id}/messages`, token)).body.data).toHaveLength(2);
    expect((await t.api('get', `/copilot/conversations/${conversation._id}/messages`, stranger)).status).toBe(404);
    expect((await chat('Why is my cotton crop showing stress?', { conversationId: conversation._id })).content).toContain('below');
    expect((await chat('What happens if rainfall decreases next month?')).content).toContain('drought');
  });

  it('changes nothing without confirmation', async () => {
    const action = { type: 'schedule_irrigation', params: { plotId, liters: 500, inHours: 1 } };
    expect((await t.api('post', '/copilot/actions', token).send({ farmId, action })).status).toBe(400);
    expect((await t.api('post', '/copilot/actions', stranger).send({ farmId, action, confirmed: true })).status).toBe(403);
    expect((await t.api('post', '/copilot/actions', token).send({ farmId, action, confirmed: true })).status).toBe(200);
  });

  it('never invents a disease prediction', async () => {
    const res = await t.api('post', '/disease', token).field('farmId', farmId).field('cropName', 'Cotton').field('plotId', plotId).attach('image', PNG, 'leaf.png');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({ mode: 'unavailable', predictions: [], uncertain: true });
    expect((await t.api('get', `/disease/${res.body.data._id}/image`, stranger)).status).toBe(403);
    const fake = await t.api('post', '/disease', token).field('farmId', farmId).field('cropName', 'Cotton').attach('image', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(400);
    const demo = await t.api('post', '/disease/demo', token).send({ farmId, sample: 'blight' });
    expect(demo.body.data).toMatchObject({ mode: 'demo', uncertain: true });
    await t.api('delete', `/disease/${res.body.data._id}`, token);
  });

  it('understands commands in three languages', () => {
    expect(parseVoiceCommand('Add a farming expense of 500 rupees.')).toMatchObject({ type: 'add_expense', amount: 500 });
    expect(parseVoiceCommand('५०० रुपये का खर्च जोड़ें')).toMatchObject({ type: 'add_expense', amount: 500 });
    expect(parseVoiceCommand('૫૦૦ રૂપિયાનો ખર્ચ ઉમેરો')).toMatchObject({ type: 'add_expense', amount: 500 });
    expect(parseVoiceCommand("What is today's soil moisture?").type).toBe('soil_moisture');
    expect(parseVoiceCommand('Show my cotton farm.')).toEqual({ type: 'show_farm', crop: 'Cotton' });
    expect(parseVoiceCommand('Show irrigation schedule.').type).toBe('irrigation_schedule');
    expect(parseVoiceCommand('Compare my crop yields.').type).toBe('compare_yields');
    expect(parseVoiceCommand('tell me a joke').type).toBe('unknown');
  });

  it('treats a question about which plot needs water as an irrigation question', async () => {
    for (const question of ['Which plot needs water?', 'Should I irrigate today?']) expect((await chat(question)).content).toContain('Irrigation plan');
    expect((await chat('Which crop requires less water?')).content).toContain('Seasonal water requirement');
  });
});
