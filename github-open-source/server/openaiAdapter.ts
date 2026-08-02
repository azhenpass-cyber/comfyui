export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<{ type: string; text?: string }>;
}

export interface OpenAiChatRequest {
  model?: string;
  messages: OpenAiMessage[];
}

function contentToText(content: OpenAiMessage['content']): string {
  if (typeof content === 'string') {
    return content;
  }

  return content
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();
}

export function extractPromptFromOpenAiMessages(messages: OpenAiMessage[]): string {
  const userMessages = messages.filter((message) => message.role === 'user');
  const lastUserMessage = userMessages.at(-1);

  if (!lastUserMessage) {
    throw new Error('OpenAI-compatible 请求里没有 user 消息');
  }

  const prompt = contentToText(lastUserMessage.content).trim();
  if (!prompt) {
    throw new Error('OpenAI-compatible 请求里的 user 消息为空');
  }

  return prompt;
}

export function toOpenAiChatResponse(id: string, content: string) {
  return {
    id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'tavo-comfyui-bridge',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content
        },
        finish_reason: 'stop'
      }
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0
    }
  };
}
