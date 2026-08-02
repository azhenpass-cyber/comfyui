import { describe, expect, it, vi, afterEach } from 'vitest';
import { ComfyClient } from '../server/comfyClient';
import { ComfyPromptError } from '../server/comfyError';
import type { BridgeConfig } from '../server/types';

const config = {
  comfyUrl: 'http://127.0.0.1:8188/',
  comfyClientId: 'test',
  imageTimeoutMs: 5000,
  requestTimeoutMs: 5000
} as unknown as BridgeConfig;

const REJECTION_BODY = JSON.stringify({
  error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' },
  node_errors: {
    '108': {
      class_type: 'CheckpointLoaderSimple',
      errors: [
        {
          type: 'value_not_in_list',
          extra_info: {
            input_name: 'ckpt_name',
            input_config: [['pony sdxl国风\\model.safetensors'], {}],
            received_value: 'model.safetensors'
          }
        }
      ]
    }
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ComfyClient.submitPrompt 错误处理', () => {
  it('400 校验失败时抛出翻译好的 ComfyPromptError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => REJECTION_BODY
    })));

    const client = new ComfyClient(() => config);
    await expect(client.submitPrompt({})).rejects.toThrowError(ComfyPromptError);

    try {
      await client.submitPrompt({});
    } catch (e) {
      const err = e as ComfyPromptError;
      expect(err.info.kind).toBe('model_not_found');
      expect(err.message).toContain('大模型文件不存在');
      expect(err.message).toContain('pony sdxl国风\\model.safetensors');
      // The old behaviour was `ComfyUI 提交失败：400 {json blob}`.
      expect(err.message).not.toContain('node_errors');
      expect(err.httpStatus).toBe(400);
    }
  });

  it('200 但带 node_errors 也视为失败', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        prompt_id: 'abc',
        node_errors: {
          '9': { class_type: 'KSampler', errors: [{ type: 'required_input_missing', extra_info: { input_name: 'model' } }] }
        }
      })
    })));

    const client = new ComfyClient(() => config);
    await expect(client.submitPrompt({})).rejects.toThrowError(/缺少必填输入/);
  });

  it('正常提交时返回 prompt_id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ prompt_id: 'ok-123', node_errors: {} })
    })));

    const client = new ComfyClient(() => config);
    await expect(client.submitPrompt({})).resolves.toMatchObject({ prompt_id: 'ok-123' });
  });
});

describe('ComfyClient.waitForImages 运行期错误', () => {
  it('history 里出现 execution_error 时立刻报错而不是等到超时', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        'p1': {
          outputs: {},
          status: {
            status_str: 'error',
            messages: [
              ['execution_start', {}],
              ['execution_error', { node_id: 9, node_type: 'KSampler', exception_message: 'CUDA out of memory' }]
            ]
          }
        }
      })
    })));

    const client = new ComfyClient(() => config);
    const started = Date.now();
    await expect(client.waitForImages('p1')).rejects.toThrowError(/CUDA out of memory/);
    // Must fail fast, not burn through requestTimeoutMs.
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('图片就绪时正常返回', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        'p2': { outputs: { '9': { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } }
      })
    })));

    const client = new ComfyClient(() => config);
    await expect(client.waitForImages('p2')).resolves.toHaveLength(1);
  });
});
