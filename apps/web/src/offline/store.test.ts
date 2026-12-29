import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearOffline, enqueue, flushQueue, keepMine, queued } from './store';

describe('offline queue', () => {
  beforeEach(clearOffline);

  it('sends only the signed-in user’s entries and removes applied ones', async () => {
    await enqueue('a', 'task.create', 'A', {});
    await enqueue('b', 'task.create', 'B', {});
    const sent: number[] = [];
    const result = await flushQueue('a', async (ops) => { sent.push(ops.length); return ops.map((o) => ({ clientId: o.clientId, status: 'applied' as const })); });
    expect(sent).toEqual([1]);
    expect(result.applied).toBe(1);
    expect(await queued('a')).toHaveLength(0);
    expect(await queued('b')).toHaveLength(1);
  });

  it('holds conflicts until the user decides', async () => {
    await enqueue('a', 'task.status', 'Done', { taskId: 't', baseUpdatedAt: 'old' });
    const server = { status: 'todo', updatedAt: 'new' };
    await flushQueue('a', async (ops) => [{ clientId: ops[0].clientId, status: 'conflict', server }]);
    let calls = 0;
    await flushQueue('a', async () => { calls++; return []; });
    expect(calls).toBe(0);
    await keepMine((await queued('a'))[0]);
    expect((await queued('a'))[0]).toMatchObject({ state: 'pending', payload: { baseUpdatedAt: 'new' } });
  });

  it('keeps the queue when sending fails', async () => {
    await enqueue('a', 'task.create', 'A', {});
    await expect(flushQueue('a', async () => { throw new Error('network'); })).rejects.toThrow();
    expect(await queued('a')).toHaveLength(1);
  });
});
