import { describe, expect, it } from 'vitest';
import { detectWorkflowNodes, extractKsamplerParams } from '../src/lib';

describe('workflow mapping compatibility', () => {
  it('uses KSamplerAdvanced widget positions for displayed parameters', () => {
    const workflow = {
      workflow: {
        nodes: [{
          id: 7,
          type: 'KSamplerAdvanced',
          widgets_values: ['enable', 987654, 'enable', 24, 6.5, 'euler', 'normal', 0.8, 'disable']
        }]
      }
    } as any;
    expect(extractKsamplerParams(workflow)).toEqual({
      seed: 987654,
      steps: 24,
      cfg: 6.5,
      sampler: 'euler',
      scheduler: 'normal',
      denoise: 0.8
    });
  });

  it('prefers a standard sampler when a workflow also has SamplerCustom', () => {
    const result = detectWorkflowNodes({
      nodes: [
        { id: 1, type: 'KSampler', widgets_values: [123, 'fixed', 20, 7, 'euler', 'normal', 1], inputs: [] },
        { id: 2, type: 'SamplerCustom', widgets_values: ['noise', 'guider', 'sampler', 'sigmas', 'latent'], inputs: [] }
      ],
      links: []
    });
    expect(result.suggested.seed).toEqual(['1', 'widgets_values', '0']);
  });

  it('does not invent a seed mapping for SamplerCustom alone', () => {
    const result = detectWorkflowNodes({
      nodes: [{ id: 2, type: 'SamplerCustom', widgets_values: ['noise', 'guider', 'sampler', 'sigmas', 'latent'], inputs: [] }],
      links: []
    });
    expect(result.suggested.seed).toEqual([]);
  });
});
