import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { checkWorkflow } from '../server/workflowCheck';
import type { BridgeConfig } from '../server/types';

/**
 * 体检逻辑的行为固定下来，重点是那几个真实踩过的坑：
 *  - 模型判断必须按「节点类型 + 输入名」分池，不能用全局池
 *    （第三方 loader 会列裸文件名，导致少写子目录被误判为合法）
 *  - bypass / mute 的节点不算硬错
 *  - 关掉的 LoRA 槽位不算缺模型
 *  - 被 bypass 的输出节点不能算有输出
 */

const config = { comfyUrl: 'http://127.0.0.1:8188' } as BridgeConfig;

/** 最小可用的 object_info 响应 */
const objectInfo = {
  CheckpointLoaderSimple: {
    input: { required: { ckpt_name: [['sub dir/real.safetensors', 'other.safetensors']] } }
  },
  LoraLoader: {
    input: { required: { lora_name: [['loras dir/mylora.safetensors']] } }
  },
  // 第三方 loader：故意列出不带子目录的裸名，复现误判场景
  'Checkpoint Loader (LoraManager)': {
    input: { required: { ckpt_name: [['real.safetensors']] } }
  },
  'Power Lora Loader (rgthree)': {
    input: { optional: { model: ['MODEL'] } }
  },
  KSampler: { input: { required: { seed: ['INT'] } } },
  EmptyLatentImage: { input: { required: { width: ['INT'] } } },
  CLIPTextEncode: { input: { required: { text: ['STRING'] } } },
  SaveImage: { output_node: true, input: { required: {} } },
  PreviewImage: { output_node: true, input: { required: {} } }
};

const fullMapping = {
  prompt: ['1', 'widgets_values', '0'],
  negativePrompt: ['2', 'widgets_values', '0'],
  width: ['3', 'widgets_values', '0'],
  height: ['3', 'widgets_values', '1'],
  seed: ['4', 'widgets_values', '0'],
  batchSize: ['3', 'widgets_values', '2']
};

function baseNodes(): any[] {
  return [
    { id: 1, type: 'CLIPTextEncode', mode: 0, widgets_values: ['positive'] },
    { id: 2, type: 'CLIPTextEncode', mode: 0, widgets_values: ['negative'] },
    { id: 3, type: 'EmptyLatentImage', mode: 0, widgets_values: [512, 512, 1] },
    { id: 4, type: 'KSampler', mode: 0, widgets_values: [1, 'randomize', 20, 7, 'euler', 'normal', 1] },
    { id: 5, type: 'CheckpointLoaderSimple', mode: 0, widgets_values: ['sub dir/real.safetensors'] },
    { id: 6, type: 'SaveImage', mode: 0, widgets_values: ['ComfyUI'] }
  ];
}

/** 每个用例都换一遍 comfyUrl，绕过 workflowCheck 内部 60 秒的 digest 缓存 */
let urlSeq = 0;
function freshConfig(): BridgeConfig {
  urlSeq += 1;
  return { ...config, comfyUrl: `http://127.0.0.1:${8000 + urlSeq}` } as BridgeConfig;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => objectInfo
  })) as unknown as typeof fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkWorkflow', () => {
  it('结构完整的工作流应通过', async () => {
    const result = await checkWorkflow({ nodes: baseNodes() }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.comfyOnline).toBe(true);
    expect(result.problems).toHaveLength(0);
    expect(result.stats.outputNodes).toEqual(['6 SaveImage']);
  });

  it('模型少写子目录只提示，不阻断导入', async () => {
    const nodes = baseNodes();
    nodes[4].widgets_values = ['real.safetensors'];
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    const problem = result.problems.find((p) => p.kind === 'missing_model');
    expect(problem?.level).toBe('warn');
    // 建议里要给出该节点真正接受的完整路径
    expect(problem?.suggestions).toContain('sub dir/real.safetensors');
  });

  it('模型完全不存在时只提示且不给误导性建议', async () => {
    const nodes = baseNodes();
    nodes[4].widgets_values = ['nothing-like-this.safetensors'];
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    const problem = result.problems.find((p) => p.kind === 'missing_model');
    expect(problem?.suggestions).toEqual([]);
  });

  it('缺插件节点只报提示，不阻断导入', async () => {
    const nodes = baseNodes();
    nodes.push({ id: 99, type: 'TotallyUnknownNode', mode: 0, widgets_values: [] });
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'missing_node' && p.level === 'warn')).toBe(true);
  });

  it('bypass 的节点缺插件只算提示，不拦生图', async () => {
    const nodes = baseNodes();
    nodes.push({ id: 99, type: 'TotallyUnknownNode', mode: 4, widgets_values: [] });
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'missing_node' && p.level === 'warn')).toBe(true);
  });

  it('输出节点被 bypass 只提示没有输出', async () => {
    const nodes = baseNodes();
    nodes[5].mode = 4;
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'no_output' && p.level === 'warn')).toBe(true);
    expect(result.stats.outputNodes).toHaveLength(0);
  });

  it('PreviewImage 也算合法输出', async () => {
    const nodes = baseNodes();
    nodes[5] = { id: 6, type: 'PreviewImage', mode: 0, widgets_values: [] };
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.stats.outputNodes).toEqual(['6 PreviewImage']);
  });

  it('关掉的 LoRA 槽位缺文件不算问题', async () => {
    const nodes = baseNodes();
    nodes.push({
      id: 7,
      type: 'Power Lora Loader (rgthree)',
      mode: 0,
      widgets_values: [{}, { on: false, lora: 'gone.safetensors', strength: 1 }]
    });
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems).toHaveLength(0);
  });

  it('开着的 LoRA 槽位缺文件只报提示', async () => {
    const nodes = baseNodes();
    nodes.push({
      id: 7,
      type: 'Power Lora Loader (rgthree)',
      mode: 0,
      widgets_values: [{}, { on: true, lora: 'gone.safetensors', strength: 1 }]
    });
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'missing_model' && p.level === 'warn')).toBe(true);
  });

  it('映射指向不存在的节点要逐项报错', async () => {
    const staleMapping = {
      prompt: ['777', 'widgets_values', '0'],
      negativePrompt: ['2', 'widgets_values', '0'],
      width: ['3', 'widgets_values', '0'],
      height: ['3', 'widgets_values', '1'],
      seed: ['4', 'widgets_values', '0'],
      batchSize: ['3', 'widgets_values', '2']
    };
    const result = await checkWorkflow({ nodes: baseNodes() }, staleMapping, freshConfig());
    expect(result.ok).toBe(true);
    const problem = result.problems.find((p) => p.kind === 'mapping_incomplete');
    expect(problem?.nodeId).toBe('777');
  });

  it('映射全空只报提示', async () => {
    const result = await checkWorkflow({ nodes: baseNodes() }, {}, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'mapping_incomplete' && p.level === 'warn')).toBe(true);
  });

  it('ComfyUI 离线时降级检查，不误报缺模型', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch);
    const result = await checkWorkflow({ nodes: baseNodes() }, fullMapping, freshConfig());
    expect(result.comfyOnline).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'comfy_offline')).toBe(true);
    expect(result.problems.some((p) => p.kind === 'missing_model')).toBe(false);
  });

  it('离线时仍能识别输出节点缺失', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    const nodes = baseNodes().slice(0, 5); // 去掉 SaveImage
    const result = await checkWorkflow({ nodes }, fullMapping, freshConfig());
    expect(result.ok).toBe(true);
    expect(result.problems.some((p) => p.kind === 'no_output' && p.level === 'warn')).toBe(true);
  });

  it('工作流内容无效时不抛异常', async () => {
    const result = await checkWorkflow(null, fullMapping, freshConfig());
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
  });
});
