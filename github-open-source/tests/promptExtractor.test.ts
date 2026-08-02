import { describe, expect, it } from 'vitest';
import { extractTavoGenerateRequest } from '../server/promptExtractor';

describe('extractTavoGenerateRequest', () => {
  it('优先使用 prompt 字段', () => {
    const request = extractTavoGenerateRequest({
      prompt: 'beautiful adult woman, long hair',
      width: 768,
      height: 1024
    });

    expect(request.prompt).toBe('beautiful adult woman, long hair');
    expect(request.width).toBe(768);
    expect(request.height).toBe(1024);
  });

  it('没有 prompt 时从 message 字段抓取普通聊天提示词', () => {
    const request = extractTavoGenerateRequest({
      message: 'beautiful adult woman, silver hair, wearing white dress, cinematic lighting'
    });

    expect(request.prompt).toBe('beautiful adult woman, silver hair, wearing white dress, cinematic lighting');
  });

  it('兼容 image###...###，只取中间内容', () => {
    const request = extractTavoGenerateRequest({
      text: 'image###beautiful adult woman, blue eyes, masterpiece###'
    });

    expect(request.prompt).toBe('beautiful adult woman, blue eyes, masterpiece');
  });

  it('没有可用文本时抛出明确错误', () => {
    expect(() => extractTavoGenerateRequest({})).toThrow('没有找到可用的生图提示词');
  });
});
