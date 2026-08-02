// 共享类型、API 封装与工具函数（前端公共层）

export type WorkflowMapping = {
  prompt: string[];
  negativePrompt: string[];
  width: string[];
  height: string[];
  seed: string[];
  batchSize: string[];
};

export type WorkflowProfile = {
  id: string;
  name: string;
  enabled: boolean;
  description?: string;
  workflow: Record<string, unknown>;
  mapping: WorkflowMapping;
  lastPositivePrompt?: string;
  lastNegativePrompt?: string;
  createdAt?: string;
  updatedAt?: string;
};

/** 工作流体检：服务端 /api/workflows/check 的返回结构 */
export type WorkflowCheckProblem = {
  level: 'error' | 'warn';
  kind: 'comfy_offline' | 'missing_node' | 'missing_model' | 'no_output' | 'mapping_incomplete';
  message: string;
  nodeId?: string;
  nodeType?: string;
  value?: string;
  suggestions?: string[];
};

export type WorkflowCheckResult = {
  ok: boolean;
  comfyOnline: boolean;
  problems: WorkflowCheckProblem[];
  summary: string;
  stats: { nodeCount: number; modelRefs: number; outputNodes: string[] };
};

export type HealthState = {
  ok: boolean;
  domain: string;
  publicBaseUrl: string;
  comfyUrl: string;
  comfyOk: boolean;
  enableComfyCalls: boolean;
  activeWorkflow: WorkflowProfile | null;
};

export type BridgeConfig = {
  publicDomain: string;
  publicBaseUrl: string;
  localApiPort: number;
  comfyUrl: string;
  tavoApiKey: string;
  requestTimeoutMs: number;
  resultMode: 'url' | 'markdown' | 'text';
  enableComfyCalls: boolean;
  logRequests: boolean;
  enableUpscale: boolean;
  comfyInstallPath: string;
  positivePromptTemplate: string;
  negativePrompt: string;
  galleryKeepCount: number;
};

export type BridgeTask = {
  id: string;
  status: string;
  prompt: string;
  workflowId?: string;
  workflowName: string;
  createdAt: string;
  imageUrls: string[];
  error?: string;
};

export type CacheStats = {
  count: number;
  totalSize: string;
  entries: { prompt: string; filename: string; createdAt: string }[];
};

/** 画廊条目：/api/gallery 返回的图片 + 关联的生图元数据 */
export type GalleryItem = {
  filename: string;
  size: number;
  mtime: string;
  workflowName: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  seed: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  model: string;
  loras: string[];
  time: string;
  status: string;
};

export type GalleryResponse = {
  ok: boolean;
  total: number;
  count: number;
  workflowNames: string[];
  items: GalleryItem[];
};

export interface ComfyNode {
  id: number;
  type: string;
  widgets_values?: unknown[];
  inputs?: { name: string; link?: number }[];
}

export interface ComfyLink {
  0: number;
  1: number;
  2: number;
  3: number;
  4: number;
  5: string;
}

export interface ExtractedKsamplerParams {
  seed?: string | number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  denoise?: number;
}

export interface ExtractedLatentParams {
  width?: number;
  height?: number;
  batchSize?: number;
}

// apiBase 动态化：
// - Electron 桌面（file:// 协议，hostname 为空）→ 用本机 127.0.0.1:7861
// - 本机浏览器（127.0.0.1/localhost）→ 用本机 127.0.0.1:7861
// - 远程/手机浏览器（公网或内网域名）→ 用当前页面域名（前提是已反代到 7861）
export const apiBase =
  typeof window !== 'undefined' &&
  window.location.protocol.startsWith('http') &&
  window.location.hostname !== '127.0.0.1' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== ''
    ? `${window.location.protocol}//${window.location.host}`
    : 'http://127.0.0.1:7861';

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
      ...options,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`无法连接本地中转服务(${apiBase})：${reason}。请确认软件已启动且 7861 端口正常`);
  }

  if (!response.ok) {
    const text = await response.text();
    let detail = text || `请求失败：${response.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) detail = String(parsed.error);
    } catch { /* plain text */ }
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

/** 生成稳定的工作流 ID（支持中文名称，避免纯中文被洗成空/单横线） */
export function sanitizeWorkflowId(input: string): string {
  const cleaned = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7afa-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (cleaned && cleaned !== '-') return cleaned.slice(0, 80);
  return `wf-${Date.now().toString(36)}`;
}

/** 把映射路径数组转成可编辑的字符串 */
export function pathToStr(arr?: string[]): string {
  return arr ? arr.join('.') : '';
}

/** 把编辑的字符串转回路径数组 */
export function strToPath(str: string): string[] {
  return str
    .split(/[.,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ─────────────────── 智能节点检测 ───────────────────

export function detectWorkflowNodes(raw: unknown) {
  const details: string[] = [];

  if (!raw || typeof raw !== 'object') {
    throw new Error('JSON 格式错误：不是一个对象');
  }

  const wf = raw as Record<string, unknown>;
  const isApiWorkflow = !Array.isArray(wf.nodes) && Object.values(wf).some((value) => {
    return value && typeof value === 'object' && !Array.isArray(value) && typeof (value as any).class_type === 'string';
  });
  const nodes: ComfyNode[] = Array.isArray(wf.nodes)
    ? (wf.nodes as ComfyNode[])
    : isApiWorkflow
      ? Object.entries(wf)
        .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value) && typeof (value as any).class_type === 'string')
        .map(([id, value]) => {
          const item = value as any;
          const inputs = item.inputs && typeof item.inputs === 'object'
            ? Object.keys(item.inputs).map((name) => ({ name }))
            : [];
          return { id: Number.isNaN(Number(id)) ? id as any : Number(id), type: String(item.class_type), inputs, widgets_values: [] } as ComfyNode;
        })
      : [];
  const links: ComfyLink[] = Array.isArray(wf.links) ? (wf.links as ComfyLink[]) : [];

  if (nodes.length === 0) {
    throw new Error('工作流 JSON 中没有可识别的 nodes 或 API 节点，请确认是 ComfyUI 导出的 workflow 文件');
  }

  const norm = (t: string) => t.replace(/\s+/g, '').toLowerCase();
  const inputPath = (node: ComfyNode, name: string): string[] =>
    isApiWorkflow ? [String(node.id), 'inputs', name] : [String(node.id), 'widgets_values', '0'];
  const findApiInput = (names: string[], predicate?: (node: ComfyNode) => boolean): string[] => {
    if (!isApiWorkflow) return [];
    for (const node of nodes) {
      if (predicate && !predicate(node)) continue;
      const input = node.inputs?.find((item) => {
        const actual = String(item.name ?? '').toLowerCase().trim();
        return names.some((name) => actual === String(name).toLowerCase().trim());
      });
      if (input) return [String(node.id), 'inputs', input.name];
    }
    return [];
  };

  const linkMap = new Map<number, ComfyLink>();
  for (const link of links) linkMap.set(link[0], link);

  const ksamplerNodes: ComfyNode[] = [];
  const clipEncodeNodes: ComfyNode[] = [];
  let latentNode: ComfyNode | null = null;

  for (const node of nodes) {
    const nt = norm(node.type);
    if (
      nt === 'ksampler' ||
      nt === 'ksampleradvanced' ||
      nt === 'samplercustom' ||
      nt === 'samplercustomadvanced'
    ) {
      ksamplerNodes.push(node);
    } else if (nt === 'cliptextencode') {
      clipEncodeNodes.push(node);
    } else if (nt === 'emptylatentimage' || nt === 'emptyimage' || nt === 'emptylatentimagebatch') {
      latentNode = node;
    }
  }

  // 标准 KSampler 优先；SamplerCustom* 通常由上游 RandomNoise 提供 seed，不能拿它的 widgets_values 猜参数。
  const standardSamplers = ksamplerNodes.filter((n) => {
    const nt = norm(n.type);
    return nt === 'ksampler' || nt === 'ksampleradvanced';
  });
  const samplerCandidates = standardSamplers.length > 0 ? standardSamplers : ksamplerNodes;
  let ksamplerNode: ComfyNode | null = null;
  if (samplerCandidates.length === 1) {
    ksamplerNode = samplerCandidates[0];
  } else if (samplerCandidates.length > 1) {
    ksamplerNode =
      samplerCandidates.find((n) => {
        const wv = n.widgets_values ?? [];
        const denoise = Number(wv[wv.length - 1]);
        return Math.abs(denoise - 1) < 0.01;
      }) ?? samplerCandidates[samplerCandidates.length - 1];
    details.push(
      '⚠️ 找到 ' + samplerCandidates.length + ' 个采样器节点，已自动选取 ID=' + ksamplerNode.id + '（如不正确可手动调整映射）'
    );
  }

  if (!ksamplerNode) {
    // 未知采样器的 widget 顺序无法可靠推断，宁可保留空映射，也不覆盖错误参数。
    details.push('⚠️ 未找到标准 KSampler，无法可靠自动检测种子映射，请导入后手动检查');
  } else {
    details.push('✅ 找到采样器节点 ID=' + ksamplerNode.id + ' (' + ksamplerNode.type + ')');
  }

  if (clipEncodeNodes.length === 0) {
    details.push('⚠️ 未找到 CLIPTextEncode 节点，无法自动检测提示词');
  } else {
    details.push('✅ 找到 ' + clipEncodeNodes.length + ' 个 CLIPTextEncode 节点 (ID: ' + clipEncodeNodes.map((n) => n.id).join(', ') + ')');
  }

  if (!latentNode) {
    details.push('⚠️ 未找到 EmptyLatentImage 节点，无法自动检测尺寸/批次');
  } else {
    details.push('✅ 找到尺寸节点 ID=' + latentNode.id + ' (' + latentNode.type + ')');
  }

  let posEncode: ComfyNode | null = null;
  let negEncode: ComfyNode | null = null;

  // 自定义节点没有固定类型时，使用 ComfyUI 导出的真实 widget 名称做第二层识别。
  // 这只补空缺，不覆盖基于连接关系得到的结果。
  const genericPath = (wanted: RegExp): string[] => {
    for (const node of nodes) {
      const inputs = Array.isArray(node.inputs) ? node.inputs : [];
      const widgets = Array.isArray(node.widgets_values) ? node.widgets_values : [];
      for (let i = 0; i < inputs.length && i < widgets.length; i++) {
        const input = inputs[i];
        if (input?.link == null && wanted.test(String(input.name ?? ''))) {
          return [String(node.id), 'widgets_values', String(i)];
        }
      }
    }
    return [];
  };
  const genericPrompt = genericPath(/^(text|prompt|positive|positive_prompt|caption|conditioning)$/i);
  const genericNegative = genericPath(/^(negative|negative_prompt|negative_text|uc|uncond)$/i);
  const genericWidth = genericPath(/^(width|image_width|target_width)$/i);
  const genericHeight = genericPath(/^(height|image_height|target_height)$/i);
  const genericSeed = genericPath(/^(seed|noise_seed|random_seed)$/i);

  if (ksamplerNode && ksamplerNode.inputs && links.length > 0) {
    const findInput = (names: string[]) => ksamplerNode!.inputs?.find((inp) => names.includes(inp.name.toLowerCase()));

    const posInput = findInput(['positive', 'positive_cond']);
    const negInput = findInput(['negative', 'negative_cond']);

    if (posInput?.link) {
      const link = linkMap.get(posInput.link);
      if (link) {
        posEncode = nodes.find((n) => String(n.id) === String(link[1])) ?? null;
        if (posEncode) details.push('🎯 正面提示词 → 节点 ID=' + posEncode.id + ' (' + posEncode.type + ')');
      }
    }
    if (negInput?.link) {
      const link = linkMap.get(negInput.link);
      if (link) {
        negEncode = nodes.find((n) => String(n.id) === String(link[1])) ?? null;
        if (negEncode) details.push('🎯 负面提示词 → 节点 ID=' + negEncode.id + ' (' + negEncode.type + ')');
      }
    }
  }

  if (!posEncode && clipEncodeNodes.length >= 1) {
    posEncode = clipEncodeNodes[0];
    details.push('⚠️ 无法通过连接追踪正面提示词，已按顺序分配到节点 ID=' + posEncode.id);
  }
  if (!negEncode && clipEncodeNodes.length >= 2) {
    negEncode = clipEncodeNodes[1];
    details.push('⚠️ 无法通过连接追踪负面提示词，已按顺序分配到节点 ID=' + negEncode.id);
  }

  // ---- LoRA 检测（标准 LoraLoader / Power Lora / 名称含 lora 的第三方）----
  const loraFindings: Array<{ nodeId: string; type: string; name: string; strength?: number; on?: boolean }> = [];
  for (const node of nodes) {
    const nt = norm(node.type);
    const wv = Array.isArray(node.widgets_values) ? node.widgets_values : [];
    if (nt === 'loraloader' || nt === 'loraloader|pysssss' || nt === 'loraloadermodelonly') {
      loraFindings.push({
        nodeId: String(node.id),
        type: node.type,
        name: String(wv[0] ?? ''),
        strength: Number(wv[1] ?? 1),
        on: true,
      });
      continue;
    }
    if (node.type === 'Power Lora Loader (rgthree)' || nt.includes('powerlora')) {
      for (const slot of wv) {
        if (slot && typeof slot === 'object' && 'lora' in (slot as any)) {
          const s = slot as any;
          loraFindings.push({
            nodeId: String(node.id),
            type: node.type,
            name: String(s.lora || ''),
            strength: Number(s.strength ?? 1),
            on: s.on !== false,
          });
        }
      }
      continue;
    }
    if (nt.includes('lora') && wv.length > 0) {
      const maybeName = typeof wv[0] === 'string' ? wv[0] : '';
      loraFindings.push({
        nodeId: String(node.id),
        type: node.type,
        name: maybeName || '(见节点参数)',
        strength: typeof wv[1] === 'number' ? wv[1] : undefined,
        on: true,
      });
    }
  }
  if (loraFindings.length === 0) {
    details.push('⚠️ 未检测到 LoRA 节点（支持 LoraLoader / Power Lora / 名称含 lora 的节点）');
  } else {
    details.push('✅ 检测到 ' + loraFindings.length + ' 个 LoRA：');
    for (const l of loraFindings) {
      const file = String(l.name || '').split(/[/\\]/).pop() || l.name || '(空)';
      const st = l.strength == null ? '' : ' · 强度 ' + Number(l.strength).toFixed(2);
      const en = l.on === false ? ' [关闭]' : '';
      details.push('   · 节点 ' + l.nodeId + ' (' + l.type + ') → ' + file + st + en);
    }
  }

  const typeCount = new Map<string, number>();
  for (const n of nodes) typeCount.set(n.type, (typeCount.get(n.type) || 0) + 1);
  details.push('📦 节点类型共 ' + typeCount.size + ' 种 / ' + nodes.length + ' 个节点');
  for (const [t, c] of [...typeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    details.push('   · ' + c + '× ' + t);
  }

  const firstPath = (...paths: string[][]): string[] => paths.find((path) => path.length > 0) ?? [];
  const apiPromptPath = firstPath(findApiInput(['positive_prompt', 'positive', 'prompt', 'text', 'caption'], (n) => norm(n.type).includes('cliptextencode')),
    findApiInput(['positive_prompt', 'positive', 'prompt', 'text', 'caption']),
    isApiWorkflow ? (() => {
      const node = nodes.find((n) => n.inputs?.some((input) => /positive|prompt|text|caption/i.test(String(input.name))));
      const input = node?.inputs?.find((item) => /positive|prompt|text|caption/i.test(String(item.name)));
      return node && input ? [String(node.id), 'inputs', input.name] : [];
    })() : []);
  const apiNegativePath = firstPath(findApiInput(['negative_prompt', 'negative', 'negative_text', 'uncond'], (n) => norm(n.type).includes('cliptextencode')),
    findApiInput(['negative_prompt', 'negative', 'negative_text', 'uncond']));
  const apiWidthPath = findApiInput(['width', 'image_width', 'target_width']);
  const apiHeightPath = findApiInput(['height', 'image_height', 'target_height']);
  const apiSeedPath = findApiInput(['seed', 'noise_seed', 'random_seed']);
  const apiBatchPath = findApiInput(['batch_size', 'batch', 'count']);
  const suggested: WorkflowMapping = {
    prompt: isApiWorkflow ? firstPath(apiPromptPath, genericPrompt) : (posEncode ? [String(posEncode.id), 'widgets_values', '0'] : genericPrompt),
    negativePrompt: isApiWorkflow ? firstPath(apiNegativePath, genericNegative) : (negEncode ? [String(negEncode.id), 'widgets_values', '0'] : genericNegative),
    width: isApiWorkflow ? firstPath(apiWidthPath, genericWidth) : (latentNode ? [String(latentNode.id), 'widgets_values', '0'] : genericWidth),
    height: isApiWorkflow ? firstPath(apiHeightPath, genericHeight) : (latentNode ? [String(latentNode.id), 'widgets_values', '1'] : genericHeight),
    // KSampler 的 seed 在 0，KSamplerAdvanced 的 noise_seed 在 1；SamplerCustom* 通常从 RandomNoise 连线取 seed，不能硬写。
    seed: isApiWorkflow ? (apiSeedPath || genericSeed) : (ksamplerNode && norm(ksamplerNode.type) === 'ksampler'
      ? [String(ksamplerNode.id), 'widgets_values', '0']
      : ksamplerNode && norm(ksamplerNode.type) === 'ksampleradvanced'
        ? [String(ksamplerNode.id), 'widgets_values', '1']
        : genericSeed),
    batchSize: isApiWorkflow ? (apiBatchPath || genericPath(/^(batch_size|batch|count)$/i)) : (latentNode ? [String(latentNode.id), 'widgets_values', '2'] : genericPath(/^(batch_size|batch|count)$/i)),
  };

  if (!posEncode && !negEncode && !latentNode && !ksamplerNode) {
    details.push('❌ 未检测到任何可自动映射的节点，请手动配置映射路径');
  }

  return { suggested, details, loraFindings };
}

/** 生图参数记录（用于历史显示） */
export interface GenParams {
  seed?: string | number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  width?: number;
  height?: number;
  modelName?: string;
}

/** 从当前工作流提取 KSampler 参数用于显示 */
export function extractKsamplerParams(workflow: WorkflowProfile | null | undefined): ExtractedKsamplerParams | null {
  if (!workflow?.workflow?.nodes || !Array.isArray(workflow.workflow.nodes)) return null;
  const ks = (workflow.workflow.nodes as ComfyNode[]).find((n) => {
    const norm = n.type.replace(/\s+/g, '').toLowerCase();
    return norm === 'ksampler' || norm === 'ksampleradvanced';
  });
  if (!ks || !ks.widgets_values) return null;
  const w = ks.widgets_values;
  const numberAt = (index: number) => typeof w[index] === 'number' ? w[index] as number : undefined;
  const stringAt = (index: number) => typeof w[index] === 'string' ? w[index] as string : undefined;
  const advanced = ks.type.replace(/\s+/g, '').toLowerCase() === 'ksampleradvanced';
  const seedIndex = advanced ? 1 : 0;
  const stepsIndex = advanced ? 3 : 2;
  const cfgIndex = advanced ? 4 : 3;
  const samplerIndex = advanced ? 5 : 4;
  const schedulerIndex = advanced ? 6 : 5;
  const denoiseIndex = advanced ? 7 : 6;
  const seed = typeof w[seedIndex] === 'string' || typeof w[seedIndex] === 'number' ? w[seedIndex] : undefined;
  return { seed, steps: numberAt(stepsIndex), cfg: numberAt(cfgIndex), sampler: stringAt(samplerIndex), scheduler: stringAt(schedulerIndex), denoise: numberAt(denoiseIndex) };
}

/** 从当前工作流提取 EmptyLatentImage 尺寸/批次 */
export function extractLatentParams(workflow: WorkflowProfile | null | undefined): ExtractedLatentParams | null {
  if (!workflow?.workflow?.nodes || !Array.isArray(workflow.workflow.nodes)) return null;
  const node = (workflow.workflow.nodes as ComfyNode[]).find((n) => {
    const norm = n.type.replace(/\s+/g, '').toLowerCase();
    return norm === 'emptylatentimage' || norm === 'emptyimage' || norm === 'emptylatentimagebatch';
  });
  if (!node?.widgets_values) return null;
  const w = node.widgets_values;
  const numberAt = (index: number) => typeof w[index] === 'number' ? w[index] as number : undefined;
  return { width: numberAt(0), height: numberAt(1), batchSize: numberAt(2) };
}
