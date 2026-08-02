import type { JsonObject } from './types';

/**
 * Turns ComfyUI's raw validation output into a message a normal person can act on.
 *
 * ComfyUI rejects a prompt with a payload shaped like this:
 *   {
 *     "error": { "type": "prompt_outputs_failed_validation", "message": "...", ... },
 *     "node_errors": {
 *       "108": {
 *         "class_type": "CheckpointLoaderSimple",
 *         "errors": [{
 *           "type": "value_not_in_list",
 *           "details": "ckpt_name: 'a.safetensors' not in ['b.safetensors', ...]",
 *           "extra_info": { "input_name": "ckpt_name", "input_config": [[...]], "received_value": "a.safetensors" }
 *         }]
 *       }
 *     }
 *   }
 *
 * Surfacing that verbatim is useless in a chat panel, so we translate it.
 */

/** One human-readable problem found in a rejected prompt. */
export interface ComfyNodeProblem {
  nodeId: string;
  classType: string;
  inputName: string;
  /** What the workflow asked for. */
  receivedValue: string;
  /** Human-readable single-line summary. */
  message: string;
  /** Best-guess corrections (e.g. same filename under a different folder). */
  suggestions: string[];
  /** Raw ComfyUI error type, kept for debugging. */
  rawType: string;
}

export interface ComfyErrorInfo {
  /** Short, user-facing summary. Safe to show directly in a UI. */
  message: string;
  /** Machine-readable classification for clients that want to branch on it. */
  kind:
    | 'model_not_found'
    | 'missing_input'
    | 'invalid_value'
    | 'node_missing'
    | 'validation_failed'
    | 'http_error'
    | 'unknown';
  problems: ComfyNodeProblem[];
  /** Original ComfyUI payload (parsed when possible) for logs and debugging. */
  raw?: unknown;
}

/** Which inputs refer to model files on disk. */
const MODEL_INPUT_LABELS: Record<string, string> = {
  ckpt_name: '大模型',
  unet_name: 'UNET 模型',
  lora_name: 'LoRA',
  vae_name: 'VAE',
  clip_name: 'CLIP',
  clip_name1: 'CLIP',
  clip_name2: 'CLIP',
  model_name: '模型',
  control_net_name: 'ControlNet',
  upscale_model_name: '放大模型',
  style_model_name: '风格模型',
  embedding_name: 'Embedding'
};

function isModelInput(inputName: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODEL_INPUT_LABELS, inputName);
}

function labelForInput(inputName: string): string {
  return MODEL_INPUT_LABELS[inputName] ?? inputName;
}

/** Normalize a model path so "a\b.safetensors" and "a/b.safetensors" compare equal. */
function normalizePath(value: string): string {
  return String(value).replace(/\\/g, '/').toLowerCase();
}

function basename(value: string): string {
  return normalizePath(value).split('/').pop() ?? '';
}

/**
 * Pull the list of valid options out of extra_info.input_config.
 * ComfyUI shapes it as [[option, option, ...], {tooltip: ...}].
 */
function extractOptions(extraInfo: JsonObject | undefined): string[] {
  const config = extraInfo?.input_config;
  if (!Array.isArray(config) || !Array.isArray(config[0])) return [];
  return config[0].filter((x: unknown) => typeof x === 'string') as string[];
}

/**
 * The most common real-world cause: the file exists but lives under a folder,
 * and the workflow stored the bare filename (or a stale folder name).
 * Matching on basename tells the user exactly what to pick instead.
 */
function findSuggestions(received: string, options: string[]): string[] {
  if (!received || !options.length) return [];
  const wanted = basename(received);
  if (!wanted) return [];
  const sameFile = options.filter((o) => basename(o) === wanted);
  if (sameFile.length) return sameFile;
  // Fall back to a loose "starts with the same stem" match so a renamed
  // version (v1 -> v2) still gives the user something to go on.
  const stem = wanted.replace(/\.(safetensors|ckpt|pt|bin|gguf|sft|pth)$/i, '');
  if (stem.length < 4) return [];
  return options.filter((o) => basename(o).startsWith(stem.slice(0, Math.max(4, Math.floor(stem.length * 0.6)))));
}

function describeProblem(nodeId: string, classType: string, err: JsonObject): ComfyNodeProblem {
  const rawType = String(err?.type ?? 'unknown');
  const extra = (err?.extra_info ?? {}) as JsonObject;
  const inputName = String(extra?.input_name ?? '');
  const received = extra?.received_value === undefined || extra?.received_value === null
    ? ''
    : String(extra.received_value);
  const options = extractOptions(extra);
  const suggestions = findSuggestions(received, options);
  const where = `节点 ${nodeId}${classType ? ' ' + classType : ''}`;

  let message: string;

  if (rawType === 'value_not_in_list' && isModelInput(inputName)) {
    const label = labelForInput(inputName);
    message = `${label}文件不存在：${received || '(空)'}（${where}）`;
    if (suggestions.length === 1) {
      message += `。ComfyUI 里的实际路径是：${suggestions[0]}`;
    } else if (suggestions.length > 1) {
      message += `。可能应该选：${suggestions.slice(0, 3).join(' 或 ')}`;
    } else {
      message += `。ComfyUI 的模型目录里找不到同名文件，请确认文件是否已放入对应目录`;
    }
  } else if (rawType === 'value_not_in_list') {
    message = `参数「${inputName || '未知'}」的值无效：${received || '(空)'}（${where}）`;
    if (options.length) {
      message += `。可选值：${options.slice(0, 5).join(' / ')}${options.length > 5 ? ' 等' : ''}`;
    }
  } else if (rawType === 'required_input_missing') {
    message = `${where} 缺少必填输入「${inputName || '未知'}」，工作流连线可能不完整`;
  } else if (rawType === 'bad_linked_input' || rawType === 'return_type_mismatch') {
    message = `${where} 的输入「${inputName || '未知'}」连线类型不匹配`;
  } else if (rawType === 'value_smaller_than_min' || rawType === 'value_bigger_than_max') {
    message = `${where} 的「${inputName || '未知'}」超出允许范围：${received}`;
  } else if (rawType === 'invalid_prompt') {
    message = `工作流结构无效（${where}）`;
  } else {
    // Unknown type: fall back to ComfyUI's own details text, which is at least
    // one line rather than a nested blob.
    const details = String(err?.details ?? err?.message ?? '').trim();
    message = `${where} 报错：${details || rawType}`;
  }

  return { nodeId, classType, inputName, receivedValue: received, message, suggestions, rawType };
}

function kindForProblems(problems: ComfyNodeProblem[]): ComfyErrorInfo['kind'] {
  if (!problems.length) return 'validation_failed';
  const first = problems[0];
  if (first.rawType === 'value_not_in_list') {
    return isModelInput(first.inputName) ? 'model_not_found' : 'invalid_value';
  }
  if (first.rawType === 'required_input_missing') return 'missing_input';
  return 'validation_failed';
}

/**
 * Parse a ComfyUI /prompt rejection body (object or JSON string) into
 * something worth showing a user.
 */
export function parseComfyPromptError(body: unknown, httpStatus?: number): ComfyErrorInfo {
  let parsed: JsonObject | null = null;

  if (typeof body === 'string') {
    const text = body.trim();
    if (text.startsWith('{')) {
      try {
        parsed = JSON.parse(text) as JsonObject;
      } catch {
        parsed = null;
      }
    }
    if (!parsed) {
      // Not JSON at all — return the text as-is, trimmed to something sane.
      const short = text.slice(0, 300) || `ComfyUI 返回了错误${httpStatus ? '（HTTP ' + httpStatus + '）' : ''}`;
      return { message: short, kind: 'http_error', problems: [], raw: body };
    }
  } else if (body && typeof body === 'object') {
    parsed = body as JsonObject;
  }

  if (!parsed) {
    return {
      message: `ComfyUI 提交失败${httpStatus ? '（HTTP ' + httpStatus + '）' : ''}`,
      kind: 'http_error',
      problems: [],
      raw: body
    };
  }

  const problems: ComfyNodeProblem[] = [];
  const nodeErrors = parsed.node_errors;

  if (nodeErrors && typeof nodeErrors === 'object') {
    for (const [nodeId, entry] of Object.entries(nodeErrors as JsonObject)) {
      const classType = String((entry as JsonObject)?.class_type ?? '');
      const errs = (entry as JsonObject)?.errors;
      if (Array.isArray(errs) && errs.length) {
        for (const err of errs) {
          problems.push(describeProblem(nodeId, classType, err as JsonObject));
        }
      } else {
        // Some ComfyUI builds report a node-level message with no errors array.
        const details = String((entry as JsonObject)?.message ?? '').trim();
        problems.push({
          nodeId,
          classType,
          inputName: '',
          receivedValue: '',
          message: `节点 ${nodeId}${classType ? ' ' + classType : ''} 报错${details ? '：' + details : ''}`,
          suggestions: [],
          rawType: 'node_error'
        });
      }
    }
  }

  if (problems.length) {
    // Lead with the first problem; mention the rest by count so the message
    // stays short enough for a toast while remaining complete.
    const head = problems[0].message;
    const message = problems.length === 1 ? head : `${head}（另有 ${problems.length - 1} 处问题）`;
    return { message, kind: kindForProblems(problems), problems, raw: parsed };
  }

  // No node_errors: fall back to the top-level error object.
  const topError = parsed.error as JsonObject | undefined;
  if (topError) {
    const type = String(topError.type ?? '');
    const msg = String(topError.message ?? '').trim();
    const details = String(topError.details ?? '').trim();
    if (type === 'prompt_outputs_failed_validation') {
      return {
        message: '工作流校验失败：ComfyUI 拒绝了这次生图请求，请检查工作流的模型和连线',
        kind: 'validation_failed',
        problems: [],
        raw: parsed
      };
    }
    return {
      message: [msg || type || 'ComfyUI 提交失败', details].filter(Boolean).join('：').slice(0, 300),
      kind: 'validation_failed',
      problems: [],
      raw: parsed
    };
  }

  return {
    message: `ComfyUI 提交失败${httpStatus ? '（HTTP ' + httpStatus + '）' : ''}`,
    kind: 'unknown',
    problems: [],
    raw: parsed
  };
}

/**
 * Error thrown when ComfyUI rejects a prompt. Carries the translated message so
 * every API layer above can surface it without re-parsing.
 */
export class ComfyPromptError extends Error {
  readonly info: ComfyErrorInfo;
  readonly httpStatus?: number;

  constructor(info: ComfyErrorInfo, httpStatus?: number) {
    super(info.message);
    this.name = 'ComfyPromptError';
    this.info = info;
    this.httpStatus = httpStatus;
  }
}

/**
 * Last-mile helper for API responses: turn any thrown value into a message
 * that is safe and useful to show a user, plus optional structured detail.
 */
export function toUserFacingError(error: unknown): { message: string; kind: ComfyErrorInfo['kind']; detail?: unknown } {
  if (error instanceof ComfyPromptError) {
    return {
      message: error.info.message,
      kind: error.info.kind,
      detail: { problems: error.info.problems, raw: error.info.raw }
    };
  }

  const text = error instanceof Error ? error.message : String(error);
  const clean = text.replace(/^Error:\s*/, '').trim();

  // Common non-ComfyUI failures, phrased for a normal user.
  if (/aborted|AbortError/i.test(clean)) {
    return { message: 'ComfyUI 响应超时，请确认 ComfyUI 仍在运行', kind: 'http_error' };
  }
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|network/i.test(clean)) {
    return { message: '连不上 ComfyUI，请确认 ComfyUI 已启动且地址正确', kind: 'http_error' };
  }
  if (/生图超时/.test(clean)) {
    return { message: clean, kind: 'http_error' };
  }

  return { message: clean || '未知错误', kind: 'unknown' };
}
