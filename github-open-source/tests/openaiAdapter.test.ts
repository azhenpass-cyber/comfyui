import { describe, expect, it } from 'vitest';
import { extractPromptFromOpenAiMessages, toOpenAiChatResponse } from '../server/openaiAdapter';

describe('openaiAdapter', () => {
  it('从最后一条用户消息里提取生图提示词', () => {
    const prompt = extractPromptFromOpenAiMessages([
      { role: 'system', content: '你是生图助手' },
      { role: 'user', content: '帮我生成一张雨夜霓虹街头头像' }
    ]);

    expect(prompt).toBe('帮我生成一张雨夜霓虹街头头像');
  });

  it('把图片 Markdown 包装成 OpenAI-compatible 响应', () => {
    const response = toOpenAiChatResponse('chatcmpl-test', '![图](https://your-domain.example/a.png)');

    expect(response.object).toBe('chat.completion');
    expect(response.choices[0].message.content).toBe('![图](https://your-domain.example/a.png)');
  });
});
