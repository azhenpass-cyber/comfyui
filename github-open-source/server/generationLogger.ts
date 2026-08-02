import fs from 'node:fs';
import path from 'node:path';
import type { JsonObject } from './types';

export interface GenLogEntry {
  id: string;
  time: string;
  workflowName: string;
  model: string;
  vae: string;
  loras: string[];
  positivePrompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  batchSize: number;
  seed: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  denoise: number;
  imageFilename: string;
  status?: 'pending' | 'done' | 'failed';
  error?: string;
  /** 记录对应的图片文件是否仍存在（由服务端标注，前端据此显示占位而非破图） */
  fileExists?: boolean;
}

const LOG_PATH = path.join(process.cwd(), 'data', 'gen_log.json');
/** 日志保留条数上限；0 = 不限制（永久保留，靠界面「清空日志」手动清理） */
const MAX_LOGS = 0;
/** SSE 实时推送的条数（只推最新的，前端按 id 合并，不影响已加载的更早记录） */
const LIVE_PUSH_LIMIT = 100;

/** 从 PNG IHDR chunk 读取实际像素尺寸（当工作流尺寸来自连线引用无法解析时兜底） */
function readPngDimensions(imagePath: string): { width: number; height: number } {
  try {
    const buf = fs.readFileSync(imagePath);
    if (buf[0] !== 0x89 || buf[1] !== 0x50) return { width: 0, height: 0 };
    // IHDR 紧跟在 8 字节 PNG 签名之后
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { width, height };
  } catch {
    return { width: 0, height: 0 };
  }
}

/** 从 PNG tEXt 块读取 ComfyUI 写入的 prompt 元数据 */
/** 读取 PNG tEXt/iTXt 文本块 */
function readPngTextChunks(imagePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    if (!fs.existsSync(imagePath)) return out;
    const buf = fs.readFileSync(imagePath);
    if (buf[0] !== 0x89 || buf[1] !== 0x50) return out;
    let offset = 8;
    while (offset < buf.length - 8) {
      const len = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      if (type === 'tEXt') {
        const data = buf.slice(offset + 8, offset + 8 + len);
        const nullIdx = data.indexOf(0);
        if (nullIdx > 0) {
          const key = data.slice(0, nullIdx).toString('utf8');
          const value = data.slice(nullIdx + 1).toString('utf8');
          if (key) out[key] = value;
        }
      } else if (type === 'iTXt') {
        const data = buf.slice(offset + 8, offset + 8 + len);
        const nullIdx = data.indexOf(0);
        if (nullIdx > 0) {
          const key = data.slice(0, nullIdx).toString('utf8');
          let p = nullIdx + 1;
          if (p < data.length) {
            const compressed = data[p];
            p += 2;
            while (p < data.length && data[p] !== 0) p++;
            p++;
            while (p < data.length && data[p] !== 0) p++;
            p++;
            if (!compressed && p <= data.length) out[key] = data.slice(p).toString('utf8');
          }
        }
      } else if (type === 'IEND') {
        break;
      }
      offset += 12 + len;
    }
  } catch {}
  return out;
}

/** 从 PNG tEXt 块读取 ComfyUI 写入的 prompt 元数据 */
function readPngPrompt(imagePath: string): JsonObject | null {
  try {
    const chunks = readPngTextChunks(imagePath);
    if (chunks.prompt) {
      try { return JSON.parse(chunks.prompt) as JsonObject; } catch {}
    }
  } catch {}
  return null;
}

/** 模拟 AnimaPromptPlus._split_prompt_tokens：按逗号/换行分割，去 _raw_ 前缀，过滤空 token */
function animaSplitTokens(value: string): string[] {
  const normalized = String(value || '').replace(/\r/g, ',').replace(/\n/g, ',');
  return normalized
    .split(',')
    .map((part) => part.replace(/^_raw_:/, '').trim())
    .filter((part) => part.length > 0);
}

/** 模拟 AnimaPromptPlus._artist_tokens：统一归一化为 @artist 格式 */
function animaArtistTokens(value: string): string[] {
  return animaSplitTokens(value)
    .map((tag) => {
      let clean = tag;
      if (clean.startsWith('@')) clean = clean.slice(1).trim();
      else if (clean.toLowerCase().startsWith('by ')) clean = clean.slice(3).trim();
      else clean = clean.trim();
      return clean ? `@${clean}` : '';
    })
    .filter((t) => t.length > 0);
}

/** 模拟 AnimaPromptPlus._compose_prompt_text：按固定顺序拼接所有分区 */
function composeAnimaPromptText(
  qualityPrompt: string,
  artistTags: string,
  characterTags: string,
  clothingTags: string,
  poseTags: string,
  backgroundTags: string,
  extraPrompt: string,
  separator: string,
): string {
  const parts: string[] = [];
  parts.push(...animaSplitTokens(qualityPrompt));
  parts.push(...animaArtistTokens(artistTags));
  parts.push(...animaSplitTokens(characterTags));
  parts.push(...animaSplitTokens(clothingTags));
  parts.push(...animaSplitTokens(poseTags));
  parts.push(...animaSplitTokens(backgroundTags));
  parts.push(...animaSplitTokens(extraPrompt));

  if (parts.length === 0) return '';

  const sep = separator != null ? separator : ', ';
  if (sep.trim() === '' || sep.trim() === ',') {
    return parts.join(', ') + ', ';
  }
  return parts.join(sep);
}

/**
 * 递归解析某节点的 text 输出。
 * ComfyUI API 格式里，CLIPTextEncode.text 经常是 ["nodeId", slot] 连线引用，
 * 而不是字符串。当上游是 AnimaPromptPlus 时，需要模拟其拼接逻辑还原最终文本。
 */
export function resolveNodeTextOutput(
  nodes: Record<string, unknown>,
  nodeId: string,
  visited: Set<string> = new Set(),
): string {
  if (!nodeId || visited.has(nodeId)) return '';
  visited.add(nodeId);

  const node = nodes[nodeId] as any;
  if (!node || typeof node !== 'object') return '';

  const ct = String(node.class_type || '');
  const inputs = node.inputs || {};

  // AnimaPromptPlus / AnimaPromptPlusClipEncode：模拟拼接逻辑
  if (ct === 'AnimaPromptPlus' || ct === 'AnimaPromptPlusClipEncode') {
    return composeAnimaPromptText(
      String(inputs.quality_prompt ?? ''),
      String(inputs.artist_tags ?? ''),
      String(inputs.character_tags ?? ''),
      String(inputs.clothing_tags ?? ''),
      String(inputs.pose_tags ?? ''),
      String(inputs.background_tags ?? ''),
      String(inputs.extra_prompt ?? ''),
      String(inputs.separator ?? ', '),
    );
  }

  // CLIPTextEncode / ShowText|pysssss：text 输入即输出
  if (ct === 'CLIPTextEncode' || ct === 'ShowText|pysssss') {
    const val = inputs.text;
    if (typeof val === 'string') return val;
    if (Array.isArray(val)) return resolveNodeTextOutput(nodes, String(val[0]), visited);
    return '';
  }

  // 其他节点：尝试取 text 输入
  const textVal = inputs.text;
  if (typeof textVal === 'string') return textVal;
  if (Array.isArray(textVal)) return resolveNodeTextOutput(nodes, String(textVal[0]), visited);

  return '';
}

/** 从 PNG 元数据提取完整生图参数 */
export function captureGenLogFromImage(
  imagePath: string,
  workflowName: string,
  imageFilename: string,
): GenLogEntry {
  const nodes = readPngPrompt(imagePath);
  if (!nodes) return makeEmptyEntry(workflowName, imageFilename);

  let seed = 0, steps = 0, cfg = 0, sampler = '', scheduler = '', denoise = 1;
  let posNodeId: string | null = null;
  let negNodeId: string | null = null;

  for (const [id, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const n = node as any;
    const ct = String(n.class_type || '');
    if (ct === 'KSampler' || ct === 'KSamplerAdvanced' || ct === 'SamplerCustom' || ct === 'SamplerCustomAdvanced') {
      const inp = n.inputs || {};
      seed = Number(inp.seed ?? inp.noise_seed ?? 0);
      steps = Number(inp.steps ?? 0);
      cfg = Number(inp.cfg ?? 0);
      sampler = String(inp.sampler_name ?? '');
      scheduler = String(inp.scheduler ?? '');
      denoise = Number(inp.denoise ?? 1);
      if (Array.isArray(inp.positive)) posNodeId = String(inp.positive[0]);
      if (Array.isArray(inp.negative)) negNodeId = String(inp.negative[0]);
    }
  }

  // 用递归解析器：当 CLIPTextEncode.text 是 ["154", 0] 连线引用时，
  // 会找到上游 AnimaPromptPlus 节点并模拟拼接逻辑还原最终文本。
  let positivePrompt = '';
  let negativePrompt = '';
  if (posNodeId) positivePrompt = resolveNodeTextOutput(nodes, posNodeId);
  if (negNodeId) negativePrompt = resolveNodeTextOutput(nodes, negNodeId);

  if (!positivePrompt || !negativePrompt) {
    const clipNodes = Object.entries(nodes)
      .filter(([, n]) => String((n as any).class_type) === 'CLIPTextEncode')
      .map(([id, n]) => ({ id, text: resolveNodeTextOutput(nodes, id) }))
      .filter((x) => x.text);
    if (!positivePrompt && clipNodes[0]) positivePrompt = clipNodes[0].text;
    if (!negativePrompt && clipNodes[1]) negativePrompt = clipNodes[1].text;
  }

  let model = '';
  for (const node of Object.values(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const n = node as any;
    const ct = String(n.class_type || '');
    if (ct === 'CheckpointLoaderSimple') { model = String(n.inputs?.ckpt_name ?? ''); break; }
    if (ct === 'UNETLoader') { model = String(n.inputs?.unet_name ?? ''); break; }
  }

  let vae = '';
  for (const node of Object.values(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const n = node as any;
    if (String(n.class_type) === 'VAELoader') { vae = String(n.inputs?.vae_name ?? ''); break; }
  }

  const loras: string[] = [];
  for (const node of Object.values(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const n = node as any;
    const ct = String(n.class_type || '');
    if (ct === 'LoraLoader' || ct === 'LoraLoaderModelOnly') {
      const name = String(n.inputs?.lora_name ?? '');
      if (name) loras.push(name.split(/[\/\\]/).pop() || name);
    } else if (ct === 'Power Lora Loader (rgthree)') {
      const inp = n.inputs || {};
      for (const [k, v] of Object.entries(inp)) {
        if (!/^lora_\d+$/i.test(k)) continue;
        const slot = v as any;
        if (slot && typeof slot === 'object' && slot.lora && slot.on !== false) {
          const name = String(slot.lora).split(/[\/\\]/).pop() || String(slot.lora);
          if (name) loras.push(name);
        }
      }
    }
  }

  let width = 0, height = 0, batchSize = 1;
  for (const node of Object.values(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const n = node as any;
    const ct = String(n.class_type || '');
    if (ct === 'EmptyLatentImage' || ct === 'EmptyImage' || ct === 'EmptyLatentImageBatch') {
      // width/height 可能是数字，也可能是 ["nodeId", slot] 连线引用（如 ResolutionSelector 驱动）
      const w = n.inputs?.width;
      const h = n.inputs?.height;
      width = typeof w === 'number' ? w : 0;
      height = typeof h === 'number' ? h : 0;
      batchSize = Number(n.inputs?.batch_size ?? 1);
      break;
    }
  }

  // 当 width/height 来自连线引用无法解析时，从 PNG IHDR 读取实际像素尺寸
  if (!width || !height) {
    const dims = readPngDimensions(imagePath);
    if (dims.width && dims.height) {
      width = dims.width;
      height = dims.height;
    }
  }

  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    time: new Date().toISOString(),
    workflowName,
    model: model.split(/[\/\\]/).pop() || model,
    vae: vae.split(/[\/\\]/).pop() || vae,
    loras,
    positivePrompt,
    negativePrompt,
    width, height, batchSize,
    seed, steps, cfg, sampler, scheduler, denoise,
    imageFilename,
    status: 'done',
  };
}

function makeEmptyEntry(workflowName: string, imageFilename: string): GenLogEntry {
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    time: new Date().toISOString(),
    workflowName,
    model: '', vae: '', loras: [],
    positivePrompt: '', negativePrompt: '',
    width: 0, height: 0, batchSize: 1,
    seed: 0, steps: 0, cfg: 0,
    sampler: '', scheduler: '', denoise: 1,
    imageFilename,
    status: 'done',
  };
}


/** 解析单张图片元数据（模型 / LoRA / 提示词 / KSampler），供前端在图片旁展示 */
export function parseImageMetadata(imagePath: string, workflowName = '', imageFilename = '') {
  const base = captureGenLogFromImage(imagePath, workflowName, imageFilename || path.basename(imagePath));
  const chunks = readPngTextChunks(imagePath);
  const hasMetadata = !!(chunks.prompt || chunks.parameters || chunks.workflow);
  if (chunks.parameters) {
    const text = chunks.parameters;
    if (!base.positivePrompt) {
      const pos = text.split(/\nNegative prompt:/i)[0]?.trim();
      if (pos) base.positivePrompt = pos;
    }
    if (!base.negativePrompt) {
      const nm = text.match(/Negative prompt:\s*([^\n]*)/i);
      if (nm) base.negativePrompt = nm[1].trim();
    }
    const seedM = text.match(/Seed:\s*(\d+)/i);
    if (seedM && !base.seed) base.seed = Number(seedM[1]);
    const stepM = text.match(/Steps:\s*(\d+)/i);
    if (stepM && !base.steps) base.steps = Number(stepM[1]);
    const cfgM = text.match(/CFG scale:\s*([\d.]+)/i);
    if (cfgM && !base.cfg) base.cfg = Number(cfgM[1]);
    const sizeM = text.match(/Size:\s*(\d+)x(\d+)/i);
    if (sizeM) {
      if (!base.width) base.width = Number(sizeM[1]);
      if (!base.height) base.height = Number(sizeM[2]);
    }
    const modelM = text.match(/Model:\s*([^,\n]+)/i);
    if (modelM && !base.model) base.model = modelM[1].trim();
    const samplerM = text.match(/Sampler:\s*([^,\n]+)/i);
    if (samplerM && !base.sampler) base.sampler = samplerM[1].trim();
  }
  return { ...base, rawParameters: chunks.parameters || '', hasMetadata };
}

type GenLogListener = (logs: GenLogEntry[]) => void;
const genLogListeners = new Set<GenLogListener>();

export function subscribeGenLogs(listener: GenLogListener): () => void {
  genLogListeners.add(listener);
  return () => { genLogListeners.delete(listener); };
}

function notifyGenLogListeners(): void {
  const logs = readGenLogs(LIVE_PUSH_LIMIT);
  for (const listener of genLogListeners) {
    try { listener(logs); } catch {}
  }
}

function newLogId(): string {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/** 请求一进来就写一条 pending，前端可立刻显示 */
export function createPendingGenLog(input: {
  workflowName: string;
  positivePrompt?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  batchSize?: number;
}): GenLogEntry {
  const entry: GenLogEntry = {
    id: newLogId(),
    time: new Date().toISOString(),
    workflowName: input.workflowName || '',
    model: '',
    vae: '',
    loras: [],
    positivePrompt: input.positivePrompt || '',
    negativePrompt: input.negativePrompt || '',
    width: Number(input.width || 0),
    height: Number(input.height || 0),
    batchSize: Number(input.batchSize || 1),
    seed: 0,
    steps: 0,
    cfg: 0,
    sampler: '',
    scheduler: '',
    denoise: 1,
    imageFilename: '',
    status: 'pending',
  };
  appendGenLog(entry);
  return entry;
}

export function updateGenLog(id: string, patch: Partial<GenLogEntry>): GenLogEntry | null {
  try {
    const logPath = path.join(process.cwd(), 'data', 'gen_log.json');
    if (!fs.existsSync(logPath)) return null;
    let logs: GenLogEntry[] = JSON.parse(fs.readFileSync(logPath, 'utf-8'));
    if (!Array.isArray(logs)) return null;
    const idx = logs.findIndex((x) => x && x.id === id);
    if (idx < 0) return null;
    const next = { ...logs[idx], ...patch, id: logs[idx].id, time: logs[idx].time };
    logs[idx] = next;
    fs.writeFileSync(logPath, JSON.stringify(logs, null, 2), 'utf-8');
    notifyGenLogListeners();
    return next;
  } catch (e) {
    console.error('[GenLogger] update failed:', e);
    return null;
  }
}

export function appendGenLog(entry: GenLogEntry): void {
  try {
    const logPath = path.join(process.cwd(), 'data', 'gen_log.json');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    let logs: GenLogEntry[] = [];
    if (fs.existsSync(logPath)) logs = JSON.parse(fs.readFileSync(logPath, 'utf-8'));
    logs.unshift(entry);
    if (MAX_LOGS > 0 && logs.length > MAX_LOGS) logs = logs.slice(0, MAX_LOGS);
    fs.writeFileSync(logPath, JSON.stringify(logs, null, 2), 'utf-8');
    // 通知 SSE 订阅者：请求一到达（pending）就推给前端，不用等生成完成
    notifyGenLogListeners();
  } catch (e) { console.error('[GenLogger] write failed:', e); }
}

/** limit <= 0 表示返回全部 */
export function readGenLogs(limit = 0): GenLogEntry[] {
  try {
    const logPath = path.join(process.cwd(), 'data', 'gen_log.json');
    if (!fs.existsSync(logPath)) return [];
    const logs = JSON.parse(fs.readFileSync(logPath, 'utf-8'));
    if (!Array.isArray(logs)) return [];

    // 标注每条记录对应的图片文件是否存在：前端据此显示「已清理」占位，
    // 而不是加载破图。记录本身永久保留，不删除。
    const imagesDir = path.join(process.cwd(), 'data', 'images');
    const withExists = logs.map((l) => {
      if (!l || !l.imageFilename) return l;
      try {
        return { ...l, fileExists: fs.existsSync(path.join(imagesDir, l.imageFilename)) };
      } catch {
        return { ...l, fileExists: false };
      }
    });

    return limit > 0 ? withExists.slice(0, limit) : withExists;
  } catch { return []; }
}

export function clearGenLogs(): void {
  try {
    const logPath = path.join(process.cwd(), 'data', 'gen_log.json');
    if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
  } catch {}
}

/** 删除指定图片对应的所有日志记录（画廊删图时保持日志一致） */
export function removeGenLogsByFilename(filename: string): number {
  try {
    const logPath = path.join(process.cwd(), 'data', 'gen_log.json');
    if (!fs.existsSync(logPath)) return 0;
    const logs = JSON.parse(fs.readFileSync(logPath, 'utf-8'));
    if (!Array.isArray(logs)) return 0;
    const next = logs.filter((x) => !x || String(x.imageFilename || '') !== filename);
    const removed = logs.length - next.length;
    if (removed > 0) {
      fs.writeFileSync(logPath, JSON.stringify(next, null, 2), 'utf-8');
      notifyGenLogListeners();
    }
    return removed;
  } catch (e) {
    console.error('[GenLogger] remove by filename failed:', e);
    return 0;
  }
}
