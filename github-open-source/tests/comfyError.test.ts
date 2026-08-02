import { describe, expect, it } from 'vitest';
import { parseComfyPromptError, toUserFacingError, ComfyPromptError } from '../server/comfyError';

/**
 * The payload below is a verbatim capture from the real bridge: the pony workflow
 * referenced a checkpoint by bare filename after the model folder was renamed.
 */
const REAL_CKPT_REJECTION = {
  error: {
    type: 'prompt_outputs_failed_validation',
    message: 'Prompt outputs failed validation',
    details: '',
    extra_info: {}
  },
  node_errors: {
    '108': {
      class_type: 'CheckpointLoaderSimple',
      dependent_outputs: ['8'],
      errors: [
        {
          type: 'value_not_in_list',
          message: 'Value not in list',
          details:
            "ckpt_name: 'iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors' not in ['Krea2AsianUtopian_v20.safetensors', 'pony sdxl国风\\\\iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors']",
          extra_info: {
            input_name: 'ckpt_name',
            input_config: [
              [
                'Krea2AsianUtopian_v20.safetensors',
                'chilloutmix_Ni\\chilloutmix_Ni.safetensors',
                'pony sdxl国风\\iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors',
                '二次元\\一个执念oneObsession_v22.safetensors'
              ],
              { tooltip: 'The name of the checkpoint (model) to load.' }
            ],
            received_value: 'iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors'
          }
        }
      ]
    }
  }
};

describe('parseComfyPromptError - 模型路径错误', () => {
  it('把 value_not_in_list 翻译成人话并指出正确路径', () => {
    const info = parseComfyPromptError(REAL_CKPT_REJECTION, 400);

    expect(info.kind).toBe('model_not_found');
    expect(info.message).toContain('大模型文件不存在');
    expect(info.message).toContain('iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors');
    expect(info.message).toContain('节点 108');
    expect(info.message).toContain('CheckpointLoaderSimple');
    // The whole point: tell the user the path that actually works.
    expect(info.message).toContain('pony sdxl国风\\iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors');
    // And never leak raw JSON into the user-facing line.
    expect(info.message).not.toContain('node_errors');
    expect(info.message).not.toContain('extra_info');
    expect(info.message).not.toContain('{');
  });

  it('同样的输入用 JSON 字符串传入也能解析', () => {
    const info = parseComfyPromptError(JSON.stringify(REAL_CKPT_REJECTION), 400);
    expect(info.kind).toBe('model_not_found');
    expect(info.message).toContain('大模型文件不存在');
  });

  it('保留结构化 problems 供日志排查', () => {
    const info = parseComfyPromptError(REAL_CKPT_REJECTION, 400);
    expect(info.problems).toHaveLength(1);
    expect(info.problems[0].nodeId).toBe('108');
    expect(info.problems[0].inputName).toBe('ckpt_name');
    expect(info.problems[0].suggestions).toContain(
      'pony sdxl国风\\iniverseMixSFWNSFW_ponyRealGuofengV51.safetensors'
    );
    expect(info.raw).toBeTruthy();
  });
});

describe('parseComfyPromptError - 其他错误类型', () => {
  it('LoRA 缺失时用 LoRA 而不是 ckpt 措辞', () => {
    const info = parseComfyPromptError({
      node_errors: {
        '171': {
          class_type: 'LoraLoaderModelOnly',
          errors: [
            {
              type: 'value_not_in_list',
              extra_info: {
                input_name: 'lora_name',
                input_config: [['二次元\\anima-turbo-lora-v0.2.safetensors'], {}],
                received_value: 'anima-turbo-lora-v0.2.safetensors'
              }
            }
          ]
        }
      }
    });
    expect(info.message).toContain('LoRA文件不存在');
    expect(info.message).toContain('二次元\\anima-turbo-lora-v0.2.safetensors');
    expect(info.kind).toBe('model_not_found');
  });

  it('文件在 ComfyUI 里彻底不存在时不瞎猜路径', () => {
    const info = parseComfyPromptError({
      node_errors: {
        '182': {
          class_type: 'AnimaMultiLoraLoader',
          errors: [
            {
              type: 'value_not_in_list',
              extra_info: {
                input_name: 'lora_name',
                input_config: [['完全不相关的东西.safetensors'], {}],
                received_value: 'anima-highres-aesthetic-boost.safetensors'
              }
            }
          ]
        }
      }
    });
    expect(info.message).toContain('找不到同名文件');
    expect(info.problems[0].suggestions).toHaveLength(0);
  });

  it('缺少必填输入时提示连线不完整', () => {
    const info = parseComfyPromptError({
      node_errors: {
        '9': {
          class_type: 'KSampler',
          errors: [{ type: 'required_input_missing', extra_info: { input_name: 'model' } }]
        }
      }
    });
    expect(info.kind).toBe('missing_input');
    expect(info.message).toContain('缺少必填输入');
    expect(info.message).toContain('model');
  });

  it('非模型类的枚举值错误列出可选值', () => {
    const info = parseComfyPromptError({
      node_errors: {
        '9': {
          class_type: 'KSampler',
          errors: [
            {
              type: 'value_not_in_list',
              extra_info: {
                input_name: 'sampler_name',
                input_config: [['euler', 'euler_ancestral', 'dpmpp_2m'], {}],
                received_value: 'not_a_sampler'
              }
            }
          ]
        }
      }
    });
    expect(info.kind).toBe('invalid_value');
    expect(info.message).toContain('sampler_name');
    expect(info.message).toContain('euler');
  });

  it('多个问题时提示还有几处', () => {
    const info = parseComfyPromptError({
      node_errors: {
        '1': { class_type: 'A', errors: [{ type: 'required_input_missing', extra_info: { input_name: 'x' } }] },
        '2': { class_type: 'B', errors: [{ type: 'required_input_missing', extra_info: { input_name: 'y' } }] }
      }
    });
    expect(info.problems).toHaveLength(2);
    expect(info.message).toContain('另有 1 处问题');
  });

  it('只有顶层 error 时给出可读的校验失败说明', () => {
    const info = parseComfyPromptError({
      error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' }
    });
    expect(info.kind).toBe('validation_failed');
    expect(info.message).toContain('工作流校验失败');
  });

  it('完全不是 JSON 的响应体原样截断返回', () => {
    const info = parseComfyPromptError('<html>500 Internal Server Error</html>', 500);
    expect(info.kind).toBe('http_error');
    expect(info.message).toContain('500 Internal Server Error');
  });
});

describe('toUserFacingError', () => {
  it('ComfyPromptError 直接透出翻译后的消息和 detail', () => {
    const info = parseComfyPromptError(REAL_CKPT_REJECTION, 400);
    const out = toUserFacingError(new ComfyPromptError(info, 400));
    expect(out.message).toBe(info.message);
    expect(out.kind).toBe('model_not_found');
    expect(out.detail).toBeTruthy();
  });

  it('网络类错误翻译成连不上 ComfyUI', () => {
    expect(toUserFacingError(new Error('fetch failed')).message).toContain('连不上 ComfyUI');
    expect(toUserFacingError(new Error('connect ECONNREFUSED 127.0.0.1:8188')).message).toContain('连不上 ComfyUI');
  });

  it('中断/超时错误翻译成响应超时', () => {
    expect(toUserFacingError(new Error('This operation was aborted')).message).toContain('超时');
  });

  it('生图超时保留原始说明', () => {
    const out = toUserFacingError(new Error('ComfyUI 生图超时，已等待 300 秒'));
    expect(out.message).toContain('生图超时');
  });

  it('去掉 Error: 前缀', () => {
    expect(toUserFacingError('Error: 任务已取消').message).toBe('任务已取消');
  });
});
