import { describe, expect, it } from 'vitest';
import { runGenerate } from '../server/generateHandler';

describe('runGenerate', () => {
  it('安全模式下不会调用 ComfyUI', async () => {
    const configStore = { load: () => ({ enableComfyCalls: false, publicBaseUrl: '' }) } as never;
    const workflowManager = {
      createActiveWorkflowSnapshot: () => ({ workflowId: 'test', workflowName: 'test', workflow: {}, mapping: {}, createdAt: '' })
    } as never;

    await expect(runGenerate(
      { prompt: 'test' },
      configStore,
      workflowManager,
      {} as never,
      {} as never,
      {} as never,
      {} as never
    )).rejects.toThrow();
  });
});
