import { describe, expect, it } from 'vitest';
import { flattenSavedWorkflow, toApiPrompt } from '../server/workflowConverter';

const savedWorkflow = {
  id: 'test-wf',
  last_node_id: 23,
  nodes: [
    {
      id: 12,
      type: 'CLIPTextEncode',
      inputs: [{ name: 'clip', type: 'CLIP', link: 31 }],
      outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [10] }],
      widgets_values: ['原始提示词']
    },
    {
      id: 4,
      type: 'CLIPTextEncode',
      inputs: [{ name: 'clip', type: 'CLIP', link: 30 }],
      outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [11] }],
      widgets_values: ['原始负面词']
    },
    {
      id: 3,
      type: 'EmptyLatentImage',
      inputs: [],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [12] }],
      widgets_values: [512, 512, 1]
    },
    {
      id: 11,
      type: 'KSampler',
      inputs: [
        { name: 'model', type: 'MODEL', link: 29 },
        { name: 'positive', type: 'CONDITIONING', link: 10 },
        { name: 'negative', type: 'CONDITIONING', link: 11 },
        { name: 'latent_image', type: 'LATENT', link: 12 }
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [2] }],
      widgets_values: [731313265816763, 'randomize', 20, 4, 'euler', 'karras', 1]
    },
    {
      id: 1,
      type: 'CheckpointLoaderSimple',
      inputs: [],
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: [29] },
        { name: 'CLIP', type: 'CLIP', links: [30, 31] },
        { name: 'VAE', type: 'VAE', links: [17] }
      ],
      widgets_values: ['iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors']
    },
    {
      id: 5,
      type: 'VAEDecode',
      inputs: [
        { name: 'samples', type: 'LATENT', link: 2 },
        { name: 'vae', type: 'VAE', link: 17 }
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [5] }],
      widgets_values: []
    },
    {
      id: 7,
      type: 'ImageUpscaleWithModel',
      inputs: [
        { name: 'upscale_model', type: 'UPSCALE_MODEL', link: 4 },
        { name: 'image', type: 'IMAGE', link: 5 }
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [6] }],
      widgets_values: []
    },
    {
      id: 9,
      type: 'SaveImage',
      inputs: [{ name: 'images', type: 'IMAGE', link: 6 }],
      outputs: [],
      widgets_values: ['ComfyUI']
    }
  ],
  links: [
    [2, 11, 0, 5, 0, 'LATENT'],
    [29, 1, 0, 11, 0, 'MODEL'],
    [30, 1, 1, 4, 0, 'CLIP'],
    [31, 1, 1, 12, 0, 'CLIP'],
    [10, 12, 0, 11, 1, 'CONDITIONING'],
    [11, 4, 0, 11, 2, 'CONDITIONING'],
    [12, 3, 0, 11, 3, 'LATENT']
  ]
};

describe('flattenSavedWorkflow', () => {
  it('把 nodes 数组转为以节点 ID 为键的扁平对象', () => {
    const flat = flattenSavedWorkflow(savedWorkflow);

    expect(flat['12'].class_type).toBe('CLIPTextEncode');
    expect(flat['12'].widgets_values).toEqual(['原始提示词']);
    expect(flat['4'].widgets_values).toEqual(['原始负面词']);
    expect(flat['3'].widgets_values).toEqual([512, 512, 1]);
    expect(flat['11'].widgets_values).toEqual([731313265816763, 'randomize', 20, 4, 'euler', 'karras', 1]);
    expect(flat['1'].widgets_values).toEqual(['iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors']);
    expect(Array.isArray(flat._apiLinks)).toBe(true);
  });
});

describe('toApiPrompt', () => {
  it('从扁平 workflow 转为正确的 ComfyUI API prompt 格式', () => {
    const flat = flattenSavedWorkflow(savedWorkflow);
    const prompt = toApiPrompt(flat);

    expect(prompt['12'].class_type).toBe('CLIPTextEncode');
    expect(prompt['12'].inputs.text).toBe('原始提示词');
    expect(prompt['12'].inputs.clip).toEqual(['1', 1]);

    expect(prompt['3'].class_type).toBe('EmptyLatentImage');
    expect(prompt['3'].inputs.width).toBe(512);
    expect(prompt['3'].inputs.height).toBe(512);
    expect(prompt['3'].inputs.batch_size).toBe(1);

    expect(prompt['11'].class_type).toBe('KSampler');
    expect(prompt['11'].inputs.model).toEqual(['1', 0]);
    expect(prompt['11'].inputs.positive).toEqual(['12', 0]);
    expect(prompt['11'].inputs.seed).toBe(731313265816763);
    expect(prompt['11'].inputs.steps).toBe(20);
    expect(prompt['11'].inputs.cfg).toBe(4);
    expect(prompt['11'].inputs.sampler_name).toBe('euler');
  });

  it('已有的 flat workflow（不含 nodes 数组）直接返回', () => {
    const alreadyFlat = { '12': { class_type: 'CLIPTextEncode', widgets_values: ['test'] } };
    const result = flattenSavedWorkflow(alreadyFlat);
    expect(result).toBe(alreadyFlat);
  });
});