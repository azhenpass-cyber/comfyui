import { describe, expect, it, vi } from 'vitest';
import { applyTavoRequestToWorkflow } from '../server/requestMapper';
import type { WorkflowMapping } from '../server/types';

describe('applyTavoRequestToWorkflow', () => {
  it('把 Tavo 请求参数写入真实 workflow 的 widgets_values 路径（节点 12/4/3）', () => {
    const workflow = {
      '12': { widgets_values: ['原始默认提示词'] },
      '4': { widgets_values: ['原始默认负面词'] },
      '3': { widgets_values: [1024, 1024, 1] }
    };
    const mapping: WorkflowMapping = {
      prompt: ['12', 'widgets_values', '0'],
      negativePrompt: ['4', 'widgets_values', '0'],
      width: ['3', 'widgets_values', '0'],
      height: ['3', 'widgets_values', '1']
    };

    const result = applyTavoRequestToWorkflow(workflow, mapping, {
      prompt: '赛博朋克猫耳少女',
      negativePrompt: '低质量，模糊',
      width: 768,
      height: 1024
    });

    expect(result['12'].widgets_values[0]).toBe('赛博朋克猫耳少女');
    expect(result['4'].widgets_values[0]).toBe('低质量，模糊');
    expect(result['3'].widgets_values[0]).toBe(768);
    expect(result['3'].widgets_values[1]).toBe(1024);
  });

  it('请求没有提供的参数不会覆盖 workflow 默认值', () => {
    const workflow = {
      '11': { widgets_values: [731313265816763, 'randomize', 20, 4, 'euler', 'karras', 1] },
      '12': { widgets_values: ['旧提示词'] }
    };
    const mapping: WorkflowMapping = {
      seed: ['11', 'widgets_values', '0'],
      prompt: ['12', 'widgets_values', '0']
    };

    const random = vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
    const result = applyTavoRequestToWorkflow(workflow, mapping, { prompt: '新提示词' });

    expect(result['11'].widgets_values[0]).toBe(123456789000);
    expect(result['11'].widgets_values[1]).toBe('fixed');
    expect(result['12'].widgets_values[0]).toBe('新提示词');
    random.mockRestore();
  });
});
