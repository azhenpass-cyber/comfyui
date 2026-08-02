import type { TavoGenerateRequest } from './types';

const textFieldNames = ['prompt', 'message', 'text', 'content', 'input', 'response'];

function firstText(body: Record<string, unknown>): string | undefined {
  for (const fieldName of textFieldNames) {
    const value = body[fieldName];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function stripImageBlock(text: string): string {
  const match = text.match(/image###([\s\S]*?)###/i);
  return (match?.[1] ?? text).trim();
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

export function decodePromptInput(raw: string | undefined): string {
  if (!raw) {
    return '';
  }

  const trimmed = raw.trim();

  // 如果 prompt 是 base64 编码，尝试解码
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length % 4 === 0) {
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf-8');
      if (decoded && /^[\x20-\x7E\u4e00-\u9fa5\s]*$/.test(decoded)) {
        return decoded.trim();
      }
    } catch {
      // 不是 base64，继续用原值
    }
  }

  // 如果 prompt 里包含 %20 等 URL 编码，浏览器/框架通常已经解码，这里再做一次保险解码
  try {
    if (trimmed.includes('%')) {
      return decodeURIComponent(trimmed);
    }
  } catch {
    // 解码失败就用原值
  }

  return trimmed;
}

export function extractTavoGenerateRequest(body: Record<string, unknown>): TavoGenerateRequest {
  const rawText = firstText(body);
  const prompt = decodePromptInput(rawText ? stripImageBlock(rawText) : '');

  if (!prompt) {
    throw new Error('没有找到可用的生图提示词');
  }

  return {
    prompt,
    negativePrompt: typeof body.negativePrompt === 'string' ? body.negativePrompt : undefined,
    width: numberOrUndefined(body.width),
    height: numberOrUndefined(body.height),
    seed: numberOrUndefined(body.seed),
    batchSize: numberOrUndefined(body.batchSize)
  };
}