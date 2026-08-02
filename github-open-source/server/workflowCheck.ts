import type { BridgeConfig, JsonObject } from './types';

/**
 * 工作流「体检」：导入时就把会导致生图失败的问题查出来，而不是等用户点生成才报错。
 *
 * 真实世界里工作流跑不起来，绝大多数是这几种原因：
 *   1. 缺插件节点  —— 别人的工作流用了本机没装的自定义节点
 *   2. 缺模型文件  —— checkpoint / LoRA / VAE 的文件名或子目录对不上
 *   3. 没有输出节点 —— 没有 SaveImage / PreviewImage，生图跑完取不到图
 *   4. 映射不完整   —— 自动识别没找齐提示词/尺寸/种子节点
 *
 * 判断依据全部来自 ComfyUI 自己的 /object_info：它同时给出「本机装了哪些节点」
 * 和「每个下拉框里有哪些可选文件」，所以不需要去猜 ComfyUI 的目录结构。
 */

export type WorkflowCheckLevel = 'error' | 'warn';

export type WorkflowCheckKind =
  | 'comfy_offline'
  | 'missing_node'
  | 'missing_model'
  | 'no_output'
  | 'mapping_incomplete';

export interface WorkflowCheckProblem {
  /** error = 基本一定跑不起来；warn = 可能有影响，但不拦着用 */
  level: WorkflowCheckLevel;
  kind: WorkflowCheckKind;
  /** 直接可以显示给用户的一句话 */
  message: string;
  nodeId?: string;
  nodeType?: string;
  /** 出问题的值（缺失的模型文件名等） */
  value?: string;
  /** 猜测的正确写法（同名不同目录等） */
  suggestions?: string[];
}

export interface WorkflowCheckResult {
  /** 没有 error 级问题就是 true */
  ok: boolean;
  /** ComfyUI 是否在线。离线时只能做不依赖 ComfyUI 的检查 */
  comfyOnline: boolean;
  problems: WorkflowCheckProblem[];
  /** 一句话总结，可直接显示 */
  summary: string;
  stats: {
    nodeCount: number;
    /** 检查过的模型引用数量 */
    modelRefs: number;
    outputNodes: string[];
  };
}

/** 模型文件后缀：用来从 widgets_values 里认出「这是个模型文件名」 */
const MODEL_EXT = /\.(safetensors|ckpt|pt|pth|bin|gguf|sft|onnx|vae)$/i;

/** 输入名 → 中文label，报错文案用 */
const MODEL_LABELS: Record<string, string> = {
  ckpt_name: '大模型',
  unet_name: 'UNET 模型',
  lora_name: 'LoRA',
  vae_name: 'VAE',
  clip_name: 'CLIP',
  clip_name1: 'CLIP',
  clip_name2: 'CLIP',
  control_net_name: 'ControlNet',
  upscale_model_name: '放大模型',
  style_model_name: '风格模型',
  embedding_name: 'Embedding',
  model_name: '模型'
};

interface ObjectInfoDigest {
  /** 本机已安装的节点类型 */
  nodeTypes: Set<string>;
  /** 标记为输出节点的类型（SaveImage / PreviewImage / 各种第三方保存节点） */
  outputTypes: Set<string>;
  /** 所有下拉框里出现过的模型文件（规范化后） */
  allModels: Set<string>;
  /** 输入名 → 候选集合。跨节点类型合并，仅作兜底 */
  byInput: Map<string, Set<string>>;
  /**
   * "节点类型|输入名" → 候选集合。判断必须优先用这个：
   * 不同插件对同一种模型的可选写法不一样（有的列裸文件名，有的列带子目录的），
   * 只有拿该节点自己的候选列表比对才不会误判。
   */
  byNodeInput: Map<string, Set<string>>;
  /** 规范化名 → 原始大小写，给用户的建议要显示原样路径 */
  originalByNorm: Map<string, string>;
}

let digestCache: { at: number; comfyUrl: string; digest: ObjectInfoDigest } | null = null;
const DIGEST_TTL_MS = 60_000;

/** 统一斜杠 + 小写，让 "a\b.safetensors" 和 "a/B.safetensors" 视为同一个文件 */
function norm(value: string): string {
  return String(value).replace(/\\/g, '/').trim().toLowerCase();
}

function basename(value: string): string {
  return norm(value).split('/').pop() ?? '';
}

function looksLikeModelFile(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && MODEL_EXT.test(value.trim());
}

/**
 * 把 /object_info 压成体检需要的几个集合。
 * 整份 object_info 有 5MB 左右，所以按 comfyUrl 缓存 60 秒。
 */
async function loadObjectInfo(config: BridgeConfig): Promise<ObjectInfoDigest | null> {
  const comfyUrl = String(config.comfyUrl || '').replace(/\/$/, '');
  if (!comfyUrl) return null;

  if (digestCache && digestCache.comfyUrl === comfyUrl && Date.now() - digestCache.at < DIGEST_TTL_MS) {
    return digestCache.digest;
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    let raw: unknown;
    try {
      const resp = await fetch(`${comfyUrl}/object_info`, { signal: ctrl.signal });
      if (!resp.ok) return null;
      raw = await resp.json();
    } finally {
      clearTimeout(timer);
    }

    if (!raw || typeof raw !== 'object') return null;

    const nodeTypes = new Set<string>();
    const outputTypes = new Set<string>();
    const allModels = new Set<string>();
    const byInput = new Map<string, Set<string>>();
    const byNodeInput = new Map<string, Set<string>>();
    const originalByNorm = new Map<string, string>();

    for (const [typeName, info] of Object.entries(raw as JsonObject)) {
      if (!typeName || !info || typeof info !== 'object') continue;
      nodeTypes.add(typeName);
      if ((info as JsonObject).output_node) outputTypes.add(typeName);

      const input = (info as JsonObject).input;
      if (!input || typeof input !== 'object') continue;

      for (const section of ['required', 'optional'] as const) {
        const group = (input as JsonObject)[section];
        if (!group || typeof group !== 'object') continue;

        for (const [inputName, spec] of Object.entries(group as JsonObject)) {
          // 下拉框的形状是 [[选项, 选项, ...], {配置}]
          if (!Array.isArray(spec) || !Array.isArray(spec[0])) continue;
          for (const option of spec[0]) {
            if (!looksLikeModelFile(option)) continue;
            const key = norm(option);
            allModels.add(key);
            if (!originalByNorm.has(key)) originalByNorm.set(key, String(option));

            let bucket = byInput.get(inputName);
            if (!bucket) { bucket = new Set<string>(); byInput.set(inputName, bucket); }
            bucket.add(key);

            const scopedKey = `${typeName}|${inputName}`;
            let scoped = byNodeInput.get(scopedKey);
            if (!scoped) { scoped = new Set<string>(); byNodeInput.set(scopedKey, scoped); }
            scoped.add(key);
          }
        }
      }
    }

    const digest: ObjectInfoDigest = { nodeTypes, outputTypes, allModels, byInput, byNodeInput, originalByNorm };
    digestCache = { at: Date.now(), comfyUrl, digest };
    return digest;
  } catch {
    return null;
  }
}

/** 同名不同目录 / 同前缀，给用户一个能照着改的候选（返回原始大小写路径） */
function suggestFor(
  received: string,
  digest: ObjectInfoDigest,
  nodeType?: string,
  inputName?: string
): string[] {
  const pool =
    (nodeType && inputName && digest.byNodeInput.get(`${nodeType}|${inputName}`)) ||
    (inputName && digest.byInput.get(inputName)) ||
    digest.allModels;
  const wanted = basename(received);
  if (!wanted) return [];

  const original = (key: string) => digest.originalByNorm.get(key) ?? key;

  const sameFile: string[] = [];
  for (const candidate of pool) {
    if (basename(candidate) === wanted) sameFile.push(original(candidate));
  }
  if (sameFile.length) return sameFile.slice(0, 3);

  const stem = wanted.replace(MODEL_EXT, '');
  if (stem.length < 4) return [];
  const prefix = stem.slice(0, Math.max(4, Math.floor(stem.length * 0.6)));
  const loose: string[] = [];
  for (const candidate of pool) {
    if (basename(candidate).startsWith(prefix)) loose.push(original(candidate));
    if (loose.length >= 3) break;
  }
  return loose;
}

/** 从一个节点里挖出所有「模型文件引用」。兼容 Power Lora Loader 那种对象数组 widget。 */
function collectModelRefs(node: JsonObject): Array<{ value: string; enabled: boolean }> {
  const refs: Array<{ value: string; enabled: boolean }> = [];
  const widgets = node.widgets_values;
  if (!Array.isArray(widgets)) return refs;

  for (const widget of widgets) {
    if (looksLikeModelFile(widget)) {
      refs.push({ value: widget.trim(), enabled: true });
      continue;
    }
    // Power Lora Loader (rgthree) 把每个 LoRA 存成 { on, lora, strength }
    if (widget && typeof widget === 'object' && !Array.isArray(widget)) {
      const slot = widget as JsonObject;
      const lora = slot.lora;
      if (looksLikeModelFile(lora)) {
        refs.push({ value: String(lora).trim(), enabled: slot.on !== false });
      }
    }
  }
  return refs;
}

/** 猜这个节点的模型输入叫什么，用来在候选池里做更精确的匹配 */
function guessInputName(nodeType: string): string | undefined {
  const t = nodeType.replace(/\s+/g, '').toLowerCase();
  if (t.includes('checkpoint')) return 'ckpt_name';
  if (t.includes('lora')) return 'lora_name';
  if (t.includes('vae')) return 'vae_name';
  if (t.includes('unet') || t.includes('diffusionmodel')) return 'unet_name';
  if (t.includes('clip')) return 'clip_name';
  if (t.includes('upscalemodel')) return 'upscale_model_name';
  if (t.includes('controlnet')) return 'control_net_name';
  return undefined;
}

/**
 * 这个模型文件是否真的可用。
 *
 * 判断必须优先用「该节点自己的候选列表」，不能用全局池：某些第三方插件
 * （如 Checkpoint Loader (LoraManager)）的下拉框里会列出不带子目录的裸文件名。
 * 若用全局池，"iniverseMix...safetensors"（少写了 "pony sdxl国风\" 前缀）
 * 会被误判为合法，而 CheckpointLoaderSimple 实际不接受这个写法，生图照样失败。
 */
function isModelAvailable(
  value: string,
  digest: ObjectInfoDigest,
  nodeType?: string,
  inputName?: string
): boolean {
  const key = norm(value);
  const file = basename(value);
  // LoRA 第三方节点经常只保存文件名或使用不同子目录；标准节点仍要求精确路径，避免把错误 checkpoint/VAE 当成可用。
  const allowBasename = inputName === 'lora_name' || !inputName;
  const matches = (pool?: Set<string>) => {
    if (!pool) return false;
    if (pool.has(key)) return true;
    return allowBasename && [...pool].some((candidate) => basename(candidate) === file);
  };
  if (nodeType && inputName) {
    const scoped = digest.byNodeInput.get(`${nodeType}|${inputName}`);
    // 节点自己的候选列表存在时，以它为最终依据，避免其他插件的裸文件名污染判断。
    if (scoped !== undefined) return matches(scoped);
  }
  const byName = inputName ? digest.byInput.get(inputName) : undefined;
  if (byName !== undefined) return matches(byName);
  return matches(digest.allModels);
}

const MAPPING_LABELS: Record<string, string> = {
  prompt: '正面提示词',
  negativePrompt: '负面提示词',
  width: '宽度',
  height: '高度',
  seed: '种子',
  batchSize: '批次数量'
};

/**
 * 体检主入口。
 * ComfyUI 离线时不报错，只是跳过「缺节点/缺模型」这两项并在结果里标明。
 */
export async function checkWorkflow(
  workflow: unknown,
  mapping: unknown,
  config: BridgeConfig
): Promise<WorkflowCheckResult> {
  const problems: WorkflowCheckProblem[] = [];

  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
    return {
      ok: false,
      comfyOnline: false,
      problems: [{ level: 'error', kind: 'mapping_incomplete', message: '工作流内容无效：需要 ComfyUI 导出的 JSON 对象' }],
      summary: '工作流内容无效',
      stats: { nodeCount: 0, modelRefs: 0, outputNodes: [] }
    };
  }

  const nodes = Array.isArray((workflow as JsonObject).nodes) ? ((workflow as JsonObject).nodes as JsonObject[]) : [];
  const digest = await loadObjectInfo(config);
  const comfyOnline = digest !== null;

  // ---- 1. 缺插件节点 / 2. 缺模型文件（都需要 ComfyUI 在线）----
  let modelRefs = 0;
  const reportedMissingNodes = new Set<string>();
  const reportedMissingModels = new Set<string>();

  if (digest) {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const nodeId = String(node.id ?? '');
      const nodeType = String(node.type ?? '');
      // mode 4 = bypass，mode 2 = mute：节点不参与执行，问题降级为提示
      const inactive = node.mode === 4 || node.mode === 2;

      if (nodeType && !digest.nodeTypes.has(nodeType) && !reportedMissingNodes.has(nodeType)) {
        reportedMissingNodes.add(nodeType);
        problems.push({
          // 缺插件只影响当前环境，不应阻止导入或让用户误以为工作流文件损坏。
          level: 'warn',
          kind: 'missing_node',
          nodeId,
          nodeType,
          message: `缺少节点「${nodeType}」：这个工作流用到了本机 ComfyUI 没有安装的插件${inactive ? '（该节点已被跳过，暂时不影响生图）' : '，生图会失败。请先在 ComfyUI 管理器里安装对应插件'}`
        });
      }

      for (const ref of collectModelRefs(node)) {
        modelRefs += 1;
        if (!ref.enabled) continue; // 用户自己关掉的 LoRA 槽位，不算问题
        const inputName = guessInputName(nodeType);
        if (isModelAvailable(ref.value, digest, nodeType, inputName)) continue;
        const key = `${nodeType}|${inputName ?? '?'}|${norm(ref.value)}`;
        if (reportedMissingModels.has(key)) continue;
        reportedMissingModels.add(key);

        const label = (inputName && MODEL_LABELS[inputName]) || '模型';
        const suggestions = suggestFor(ref.value, digest, nodeType, inputName);
        let message = `缺少${label}文件「${ref.value}」`;
        if (suggestions.length === 1) {
          message += `。ComfyUI 里的实际路径是「${suggestions[0]}」，改成这个即可`;
        } else if (suggestions.length > 1) {
          message += `。ComfyUI 里有同名文件，可能应该选：${suggestions.join(' 或 ')}`;
        } else {
          message += `。ComfyUI 的模型目录里没有这个文件，请先把它放进对应目录`;
        }
        if (inactive) message += '（该节点已被跳过，暂时不影响生图）';

        problems.push({
          // 模型路径属于每台电脑自己的环境；不同目录/插件返回格式不能判定工作流无效。
          level: 'warn',
          kind: 'missing_model',
          nodeId,
          nodeType,
          value: ref.value,
          suggestions,
          message
        });
      }
    }
  } else {
    problems.push({
      level: 'warn',
      kind: 'comfy_offline',
      message: 'ComfyUI 未连接，无法检查插件节点和模型文件是否齐全。等 ComfyUI 启动后可以再点一次「重新检查」'
    });
  }

  // ---- 3. 有没有输出节点 ----
  const FALLBACK_OUTPUT = /^(saveimage|previewimage|saveanimated|savewebp|saveimagewebsocket|image_save|savevideo)/i;
  const outputNodes: string[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const nodeType = String(node.type ?? '');
    if (!nodeType) continue;
    const isOutput = digest
      ? digest.outputTypes.has(nodeType)
      : FALLBACK_OUTPUT.test(nodeType.replace(/\s+/g, ''));
    if (!isOutput) continue;
    // 被 bypass / mute 的输出节点不算数：跑完照样取不到图
    if (node.mode === 4 || node.mode === 2) continue;
    outputNodes.push(`${node.id ?? '?'} ${nodeType}`);
  }

  if (nodes.length > 0 && outputNodes.length === 0) {
    problems.push({
      // 没有识别到输出节点时只提示，仍允许保存未知/第三方工作流。
      level: 'warn',
      kind: 'no_output',
      message: '工作流里没有启用的输出节点：请在 ComfyUI 里加一个「保存图像」（SaveImage）或「预览图像」（PreviewImage）节点，否则图片生成出来也取不回来'
    });
  }

  // ---- 4. 映射完整性 ----
  const nodeIds = new Set(nodes.map((n) => String(n?.id ?? '')));
  const map = (mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? mapping : {}) as JsonObject;
  const missingFields: string[] = [];
  for (const [field, label] of Object.entries(MAPPING_LABELS)) {
    const pathArr = map[field];
    if (!Array.isArray(pathArr) || pathArr.length === 0) {
      missingFields.push(label);
      continue;
    }
    const targetNodeId = String(pathArr[0] ?? '');
    if (targetNodeId && nodeIds.size > 0 && !nodeIds.has(targetNodeId)) {
      problems.push({
        // 映射无法确认时保留空映射，允许用户稍后手动调整。
        level: 'warn',
        kind: 'mapping_incomplete',
        nodeId: targetNodeId,
        message: `「${label}」指向了不存在的节点 ${targetNodeId}：这通常是换了新版工作流但映射还是旧的，请重新导入或在「调整映射」里改正`
      });
    }
  }
  if (missingFields.length) {
    problems.push({
      level: 'warn',
      kind: 'mapping_incomplete',
      message: `自动识别没找到：${missingFields.join('、')}。可以在「调整映射」里手动填节点号${missingFields.length >= 5 ? '，否则生图参数无法写入' : ''}`
    });
  }

  const errorCount = problems.filter((p) => p.level === 'error').length;
  const warnCount = problems.length - errorCount;
  const ok = errorCount === 0;

  let summary: string;
  if (ok && warnCount === 0) {
    summary = comfyOnline
      ? `检查通过：${nodes.length} 个节点、${modelRefs} 个模型引用全部就绪，可以直接生图`
      : `基础检查通过（${nodes.length} 个节点）。ComfyUI 未连接，模型是否齐全等启动后再确认`;
  } else if (ok) {
    summary = `可以使用，但有 ${warnCount} 处提示`;
  } else {
    summary = `发现 ${errorCount} 个会导致生图失败的问题${warnCount ? `，另有 ${warnCount} 处提示` : ''}`;
  }

  return {
    ok,
    comfyOnline,
    problems,
    summary,
    stats: { nodeCount: nodes.length, modelRefs, outputNodes }
  };
}
