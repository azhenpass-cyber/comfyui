import type { BridgeConfig, ComfyImageInfo, ComfyPromptResponse, JsonObject } from './types';
import { ComfyPromptError, parseComfyPromptError } from './comfyError.js';

function withTimeout(timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs).unref?.();
  return controller.signal;
}

function joinUrl(baseUrl: string, pathname: string): string {
  return `${baseUrl.replace(/\/$/, '')}${pathname}`;
}

export class ComfyClient {
  constructor(private readonly getConfig: () => BridgeConfig) {}

  async submitPrompt(workflow: JsonObject): Promise<ComfyPromptResponse> {
    const config = this.getConfig();
    const response = await fetch(joinUrl(config.comfyUrl, '/prompt'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: config.comfyClientId,
        prompt: workflow
      }),
      signal: withTimeout(config.imageTimeoutMs)
    });

    if (!response.ok) {
      // ComfyUI answers validation failures with a nested JSON blob. Translate it
      // here so every layer above gets a message worth showing the user.
      const text = await response.text();
      throw new ComfyPromptError(parseComfyPromptError(text, response.status), response.status);
    }

    const result = (await response.json()) as ComfyPromptResponse;

    // A 200 can still carry node_errors when ComfyUI accepts the prompt but
    // refuses to run parts of it; treat a populated map as a hard failure.
    if (result?.node_errors && Object.keys(result.node_errors).length > 0) {
      throw new ComfyPromptError(parseComfyPromptError({ node_errors: result.node_errors }, response.status));
    }

    return result;
  }

  async waitForImages(promptId: string): Promise<ComfyImageInfo[]> {
    const config = this.getConfig();
    const startedAt = Date.now();

    while (Date.now() - startedAt < config.requestTimeoutMs) {
      const response = await fetch(joinUrl(config.comfyUrl, `/history/${promptId}`), {
        signal: withTimeout(config.imageTimeoutMs)
      });

      if (!response.ok) {
        throw new Error(`ComfyUI 查询失败：${response.status}`);
      }

      const history = (await response.json()) as JsonObject;
      const item = history[promptId];
      const outputs = item?.outputs;
      const images = this.extractImageInfos(outputs);

      if (images.length > 0) {
        return images;
      }

      // A node can fail *while running* (out of memory, bad tensor shape...).
      // ComfyUI reports that in history status instead of at submit time, so
      // surface it immediately rather than waiting out the full timeout.
      const runtimeError = this.extractExecutionError(item);
      if (runtimeError) {
        throw new ComfyPromptError({
          message: runtimeError,
          kind: 'validation_failed',
          problems: [],
          raw: item?.status
        });
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    throw new Error(`ComfyUI 生图超时，已等待 ${Math.round(config.requestTimeoutMs / 1000)} 秒`);
  }

  /** Read an execution_error message out of a /history entry, if present. */
  private extractExecutionError(item: JsonObject | undefined): string | null {
    const status = item?.status;
    if (!status) return null;
    if (status.status_str && String(status.status_str) !== 'error') return null;

    const messages = status.messages;
    if (!Array.isArray(messages)) {
      return status.status_str === 'error' ? 'ComfyUI 执行出错' : null;
    }

    for (const entry of messages) {
      if (!Array.isArray(entry) || entry[0] !== 'execution_error') continue;
      const payload = (entry[1] ?? {}) as JsonObject;
      const nodeId = payload.node_id === undefined ? '' : String(payload.node_id);
      const nodeType = String(payload.node_type ?? '');
      const detail = String(payload.exception_message ?? payload.exception_type ?? '').trim();
      const where = nodeId ? `节点 ${nodeId}${nodeType ? ' ' + nodeType : ''}` : 'ComfyUI';
      return `${where} 执行出错${detail ? '：' + detail.slice(0, 200) : ''}`;
    }

    return status.status_str === 'error' ? 'ComfyUI 执行出错' : null;
  }

  async downloadImage(image: ComfyImageInfo): Promise<Buffer> {
    const config = this.getConfig();
    const params = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder ?? '',
      type: image.type ?? 'output'
    });
    const url = `${config.comfyUrl.replace(/\/$/, '')}/view?${params.toString()}`;
    const response = await fetch(url, { signal: withTimeout(config.imageTimeoutMs) });

    if (!response.ok) {
      throw new Error(`ComfyUI 下载图片失败：${response.status}`);
    }

    return Buffer.from(await response.arrayBuffer());
  }

  async interrupt(): Promise<void> {
    const config = this.getConfig();
    await fetch(joinUrl(config.comfyUrl, '/interrupt'), {
      method: 'POST',
      signal: withTimeout(config.imageTimeoutMs)
    });
  }

  private extractImageInfos(outputs: JsonObject | undefined): ComfyImageInfo[] {
    if (!outputs) {
      return [];
    }

    const images: ComfyImageInfo[] = [];

    for (const output of Object.values(outputs)) {
      const list = output?.images;
      if (!Array.isArray(list)) {
        continue;
      }

      for (const image of list) {
        if (image?.filename) {
          images.push({
            filename: String(image.filename),
            subfolder: image.subfolder ? String(image.subfolder) : '',
            type: image.type ? String(image.type) : 'output'
          });
        }
      }
    }

    return images;
  }
}
