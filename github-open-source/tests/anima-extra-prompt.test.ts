import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { applyTavoRequestToWorkflow } from '../server/requestMapper';
import { bypassUpscale, flattenSavedWorkflow, stripBypassedNodes, toApiPrompt } from '../server/workflowConverter';
import type { WorkflowMapping } from '../server/types';

const fixturePath = path.join(__dirname, 'fixtures', 'anima-extra-prompt-workflow.json');
const savedWorkflow = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));

// anima 画风选择版工作流的真实 mapping
const mapping: WorkflowMapping = {
  prompt: ['154', 'widgets_values', '6'],         // AnimaPromptPlus.extra_prompt
  negativePrompt: ['163', 'widgets_values', '0'], // CLIPTextEncode(负面).text
  width: ['177', 'widgets_values', '0'],          // EmptyLatentImage.width
  height: ['177', 'widgets_values', '1'],         // EmptyLatentImage.height
  seed: ['174', 'widgets_values', '0'],           // KSampler.seed
  batchSize: ['177', 'widgets_values', '2']       // EmptyLatentImage.batch_size
};

describe('anima 画风选择版 - Tavo prompt 到 154.extra_prompt 链路', () => {
  it('stripBypassedNodes 穿透 157(bypass) 后，154 输出直连 166 CLIPTextEncode.text', () => {
    const stripped = stripBypassedNodes(savedWorkflow) as any;
    const nodes = stripped.nodes as any[];
    const links = stripped.links as any[];

    // 157 被移除
    expect(nodes.find((n) => n.id === 157)).toBeUndefined();

    // 154 仍在
    const n154 = nodes.find((n) => n.id === 154);
    expect(n154).toBeDefined();
    expect(n154.type).toBe('AnimaPromptPlus');

    // 166 仍在
    const n166 = nodes.find((n) => n.id === 166);
    expect(n166).toBeDefined();

    // 应该有一条 link 从 154 出来连到 166 的 text 输入 (slot 1)
    const linkTo166 = links.find((l) => l[3] === 166 && l[4] === 1);
    expect(linkTo166).toBeDefined();
    expect(linkTo166![1]).toBe(154); // from_node 是 154
    expect(linkTo166![5]).toBe('STRING');
  });

  it('Tavo prompt 写入 154.widgets_values[6] (extra_prompt)', () => {
    const stripped = stripBypassedNodes(savedWorkflow);
    const flat = flattenSavedWorkflow(stripped);

    const userPrompt = '雨夜霓虹街头，1girl, masterpiece';
    const result = applyTavoRequestToWorkflow(flat, mapping, { prompt: userPrompt }, 'anima画风选择版');

    const n154 = result['154'] as any;
    expect(n154.class_type).toBe('AnimaPromptPlus');
    expect(n154.widgets_values[6]).toBe(userPrompt);

    // 其他字段保持原值
    expect(n154.widgets_values[0]).toBe('');                          // quality_prompt
    expect(n154.widgets_values[1]).toBe('@eric \\(tianqijiang\\), '); // artist_tags 保持
    expect(n154.widgets_values[7]).toBe(', ');                        // separator 保持
  });

  it('toApiPrompt 后 154.inputs.extra_prompt 是用户提示词，166.text 连到 154', () => {
    const stripped = stripBypassedNodes(savedWorkflow);
    const flat = flattenSavedWorkflow(stripped);

    const userPrompt = '雨夜霓虹街头';
    const modified = applyTavoRequestToWorkflow(flat, mapping, { prompt: userPrompt }, 'anima画风选择版');
    const apiPrompt = toApiPrompt(modified) as any;

    // 154 节点 API 格式
    const api154 = apiPrompt['154'];
    expect(api154.class_type).toBe('AnimaPromptPlus');
    expect(api154.inputs.extra_prompt).toBe(userPrompt);
    expect(api154.inputs.artist_tags).toBe('@eric \\(tianqijiang\\), ');
    expect(api154.inputs.separator).toBe(', ');
    expect(api154.inputs.quality_prompt).toBe('');

    // 166 CLIPTextEncode.text 应该连到 154 的 output[0]
    const api166 = apiPrompt['166'];
    expect(api166.class_type).toBe('CLIPTextEncode');
    expect(api166.inputs.text).toEqual(['154', 0]);
  });

  it('prompt 原样写入 extra_prompt（不做清洗）', () => {
    const stripped = stripBypassedNodes(savedWorkflow);
    const flat = flattenSavedWorkflow(stripped);

    const rawPrompt = 'Scene: 雨夜街头\nChar1: 1girl, silver hair\nUC: bad quality;\n1.2::masterpiece::';
    const result = applyTavoRequestToWorkflow(flat, mapping, { prompt: rawPrompt }, 'anima画风选择版');
    const apiPrompt = toApiPrompt(result) as any;

    // prompt 原样传入，不做任何清洗
    const written = apiPrompt['154'].inputs.extra_prompt as string;
    expect(written).toBe(rawPrompt);
  });

  it('enableUpscale=false 时 bypassUpscale 不影响 154 节点', () => {
    const stripped = stripBypassedNodes(savedWorkflow);
    const bypassed = bypassUpscale(stripped);
    const flat = flattenSavedWorkflow(bypassed);

    const result = applyTavoRequestToWorkflow(flat, mapping, { prompt: '测试' }, 'anima画风选择版');
    const apiPrompt = toApiPrompt(result) as any;

    expect(apiPrompt['154']).toBeDefined();
    expect(apiPrompt['154'].inputs.extra_prompt).toBe('测试');
  });
});
