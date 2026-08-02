import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GenerationQueue } from '../server/generationQueue';
import { TaskStore } from '../server/taskStore';

describe('GenerationQueue', () => {
  it('按顺序执行任务并支持取消排队任务', async () => {
    const filePath = path.join(os.tmpdir(), 'bridge-queue-' + Date.now() + '.json');
    const store = new TaskStore(filePath);
    const first = store.create({ prompt: 'one', workflowId: 'wf', workflowName: 'WF' });
    const second = store.create({ prompt: 'two', workflowId: 'wf', workflowName: 'WF' });
    const queue = new GenerationQueue(store, async () => {});
    const order: string[] = [];
    queue.enqueue({ taskId: first.id, run: async () => { order.push('one'); } });
    queue.enqueue({ taskId: second.id, run: async () => { order.push('two'); } });
    expect(queue.cancel(second.id)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(['one']);
    expect(store.get(second.id)?.status).toBe('cancelled');
    fs.rmSync(filePath, { force: true });
  });
});
