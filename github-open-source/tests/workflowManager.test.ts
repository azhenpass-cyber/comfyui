import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkflowManager } from '../server/workflowManager';

describe('WorkflowManager', () => {
  it('导入多套工作流后可以切换当前工作流', () => {
    const manager = new WorkflowManager();

    manager.upsertWorkflow({
      id: 'anime',
      name: '二次元头像',
      enabled: true,
      workflow: { nodes: { prompt: { inputs: { text: '' } } } },
      mapping: { prompt: ['nodes', 'prompt', 'inputs', 'text'] }
    });
    manager.upsertWorkflow({
      id: 'realistic',
      name: '写实照片',
      enabled: true,
      workflow: { nodes: { prompt: { inputs: { text: '' } } } },
      mapping: { prompt: ['nodes', 'prompt', 'inputs', 'text'] }
    });

    manager.setActiveWorkflow('realistic');

    expect(manager.getActiveWorkflow()?.id).toBe('realistic');
    expect(manager.listWorkflows().map((item) => item.id)).toEqual(['anime', 'realistic']);
  });

  it('创建任务快照后切换工作流不会影响已经提交的任务', () => {
    const manager = new WorkflowManager();
    manager.upsertWorkflow({
      id: 'anime',
      name: '二次元头像',
      enabled: true,
      workflow: { title: 'anime-v1' },
      mapping: {}
    });
    manager.upsertWorkflow({
      id: 'product',
      name: '商品图',
      enabled: true,
      workflow: { title: 'product-v1' },
      mapping: {}
    });

    manager.setActiveWorkflow('anime');
    const snapshot = manager.createActiveWorkflowSnapshot();
    manager.setActiveWorkflow('product');

    expect(snapshot.workflowId).toBe('anime');
    expect(snapshot.workflow).toEqual({ title: 'anime-v1' });
    expect(manager.getActiveWorkflow()?.id).toBe('product');
  });

  it('保存工作流和当前选择，重启管理器后可以恢复', () => {
    const filePath = path.join(os.tmpdir(), `bridge-workflows-${Date.now()}.json`);
    const manager = new WorkflowManager(filePath);

    manager.upsertWorkflow({
      id: 'anime',
      name: '二次元头像',
      enabled: true,
      workflow: { title: 'anime-v1' },
      mapping: {}
    });
    manager.upsertWorkflow({
      id: 'realistic',
      name: '写实照片',
      enabled: true,
      workflow: { title: 'realistic-v1' },
      mapping: {}
    });
    manager.setActiveWorkflow('realistic');

    const restored = new WorkflowManager(filePath);

    expect(restored.listWorkflows().map((workflow) => workflow.id)).toEqual(['anime', 'realistic']);
    expect(restored.getActiveWorkflow()?.id).toBe('realistic');

    fs.unlinkSync(filePath);
  });
});
