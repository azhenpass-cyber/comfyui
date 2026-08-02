import { useEffect, useState } from 'react';
import type { HealthState, WorkflowProfile, BridgeConfig, GenParams } from '../lib';
import { api, apiBase, extractKsamplerParams, extractLatentParams } from '../lib';
import { GalleryPanel } from './GalleryPanel';

const DEFAULT_PROMPT = 'beautiful adult woman, long silver hair, blue eyes, masterpiece, 8k, highly detailed, cinematic lighting';
const LS_HISTORY = 'tavo.genHistory';
interface GenRecord {
  url: string;
  prompt: string;
  negative: string;
  workflowName: string;
  createdAt: string;
  params?: GenParams;
}

/** 从 PNG 解析出的完整元数据（显示在图片下方，不遮挡画面） */
interface ImageMeta {
  model?: string;
  vae?: string;
  loras?: string[];
  positivePrompt?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  batchSize?: number;
  seed?: number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  denoise?: number;
  hasMetadata?: boolean;
  imageFilename?: string;
}


type GenLogEntry = {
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
  fileExists?: boolean;
};

interface Props {
  health: HealthState | null;
  workflows: WorkflowProfile[];
  config: BridgeConfig;
  setMessage: (m: string) => void;
  onAfterGenerate: () => Promise<void>;
}

/* ====== 提示词快捷标签 ====== */
interface PromptTag { label: string; value: string; category: string; }

const PROMPT_TAGS: PromptTag[] = [
  { label: '杰作', value: 'masterpiece', category: '前缀词' },
  { label: '最高画质', value: 'best quality', category: '前缀词' },
  { label: '极致画质', value: 'ultra high quality', category: '前缀词' },
  { label: '8K分辨率', value: '8k', category: '前缀词' },
  { label: '大师级', value: 'masterpiece level', category: '前缀词' },
  { label: '获奖作品', value: 'award-winning', category: '前缀词' },
  { label: '专业级', value: 'professional', category: '前缀词' },
  { label: '震撼画质', value: 'breathtaking quality', category: '前缀词' },
  { label: '超写实', value: 'photorealistic', category: '质量词' },
  { label: '原始照片', value: 'raw photo', category: '质量词' },
  { label: '超高清', value: 'ultra high definition', category: '质量词' },
  { label: 'HDR效果', value: 'HDR effect', category: '质量词' },
  { label: '精细刻画', value: 'highly detailed', category: '质量词' },
  { label: '极致细节', value: 'intricate details', category: '质量词' },
  { label: '锐利对焦', value: 'sharp focus', category: '质量词' },
  { label: '无瑕疵', value: 'flawless', category: '质量词' },
  { label: '精细纹理', value: 'fine texture', category: '质量词' },
  { label: '皮肤细节', value: 'visible skin texture', category: '质量词' },
  { label: '精致脸庞', value: 'delicate face', category: '美貌词' },
  { label: '完美肌肤', value: 'perfect skin', category: '美貌词' },
  { label: '美丽面容', value: 'beautiful face', category: '美貌词' },
  { label: '迷人眼神', value: 'captivating eyes', category: '美貌词' },
  { label: '高鼻梁', value: 'high nose bridge', category: '美貌词' },
  { label: '小脸', value: 'small face', category: '美貌词' },
  { label: '自然红唇', value: 'natural pink lips', category: '美貌词' },
  { label: '柔和表情', value: 'soft expression', category: '美貌词' },
  { label: '长睫毛', value: 'long eyelashes', category: '美貌词' },
  { label: '杏眼', value: 'almond-shaped eyes', category: '美貌词' },
  { label: '双眼皮', value: 'double eyelids', category: '美貌词' },
  { label: '瓜子脸', value: 'oval face', category: '美貌词' },
  { label: '樱桃小嘴', value: 'small delicate mouth', category: '美貌词' },
  { label: '光泽唇', value: 'glossy lips', category: '美貌词' },
  { label: '高颧骨', value: 'high cheekbones', category: '美貌词' },
  { label: '柔和下颌', value: 'soft jawline', category: '美貌词' },
  { label: '电影光', value: 'cinematic lighting', category: '后缀词' },
  { label: '柔焦', value: 'soft focus', category: '后缀词' },
  { label: '浅景深', value: 'shallow depth of field', category: '后缀词' },
  { label: '背景虚化', value: 'bokeh background', category: '后缀词' },
  { label: '特写', value: 'close-up', category: '后缀词' },
  { label: '半身像', value: 'half-body portrait', category: '后缀词' },
  { label: '全身像', value: 'full body', category: '后缀词' },
  { label: '自然光', value: 'natural lighting', category: '后缀词' },
  { label: '逆光', value: 'backlighting', category: '后缀词' },
  { label: '朦胧光', value: 'ethereal lighting', category: '后缀词' },
  { label: '夕阳暖光', value: 'golden hour', category: '后缀词' },
  { label: '花瓣飘落', value: 'flower petals falling', category: '后缀词' },
  { label: '雨景氛围', value: 'rainy atmosphere', category: '后缀词' },
  { label: '极简背景', value: 'minimalist background', category: '后缀词' },
  { label: '纯色背景', value: 'solid color background', category: '后缀词' },
  { label: '看向观众', value: 'looking at viewer', category: '后缀词' },
  { label: '温柔微笑', value: 'gentle smile', category: '后缀词' },
];

const NEG_TAGS: PromptTag[] = [
  { label: '低画质', value: 'worst quality', category: '画质' },
  { label: '渣画质', value: 'low quality', category: '画质' },
  { label: '普通画质', value: 'normal quality', category: '画质' },
  { label: '低分辨率', value: 'lowres', category: '画质' },
  { label: 'JPEG损坏', value: 'jpeg artifacts', category: '画质' },
  { label: '模糊', value: 'blurry', category: '画质' },
  { label: '过曝', value: 'overexposed', category: '画质' },
  { label: '欠曝', value: 'underexposed', category: '画质' },
  { label: '硬阴影', value: 'harsh shadows', category: '画质' },
  { label: '解剖崩坏', value: 'bad anatomy', category: '身体' },
  { label: '畸形手', value: 'bad hands', category: '身体' },
  { label: '多指', value: 'extra fingers', category: '身体' },
  { label: '缺指', value: 'fewer fingers', category: '身体' },
  { label: '手指变形', value: 'deformed fingers', category: '身体' },
  { label: '多余肢体', value: 'extra limbs', category: '身体' },
  { label: '缺肢', value: 'missing limbs', category: '身体' },
  { label: '不自然身体', value: 'unnatural body', category: '身体' },
  { label: '合体', value: 'conjoined', category: '身体' },
  { label: '克隆脸', value: 'cloned face', category: '面部' },
  { label: '烂脸', value: 'poorly drawn face', category: '面部' },
  { label: '丑', value: 'ugly', category: '面部' },
  { label: '畸形', value: 'deformed', category: '面部' },
  { label: '变异', value: 'mutated', category: '面部' },
  { label: '歪脸', value: 'disfigured', category: '面部' },
  { label: '蜡像皮', value: 'plastic skin', category: '面部' },
  { label: '不对称脸', value: 'asymmetrical face', category: '面部' },
  { label: '斗鸡眼', value: 'cross-eyed', category: '面部' },
  { label: '水印', value: 'watermark', category: '其他' },
  { label: '文字', value: 'text', category: '其他' },
  { label: '签名', value: 'signature', category: '其他' },
  { label: '多人', value: 'multiple girls', category: '其他' },
  { label: '3D渲染', value: '3d, cg, render', category: '其他' },
  { label: '插画风', value: 'illustration', category: '其他' },
  { label: '动漫源', value: 'source cartoon, source anime', category: '其他' },
];

const TAG_CATEGORIES = ['前缀词', '质量词', '美貌词', '后缀词'];
const NEG_CATEGORIES = ['画质', '身体', '面部', '其他'];

function extractModelName(workflow: WorkflowProfile | null | undefined): string {
  if (!workflow?.workflow?.nodes || !Array.isArray(workflow.workflow.nodes)) return '';
  const nodes = workflow.workflow.nodes as any[];
  for (const node of nodes) {
    const widgets = node.widgets_values;
    if (!widgets || widgets.length === 0) continue;
    const t = (node.type || '').replace(' ', '');
    if (t === 'CheckpointLoaderSimple' || t === 'UNETLoader') {
      const name = String(widgets[0] || '');
      return name.split('\\').pop()?.split('/').pop() || name;
    }
  }
  return '';
}

function extractDefaultPositive(w: WorkflowProfile | null | undefined): string {
  if (!w) return '';
  const path = w.mapping?.prompt;
  if (!path || path.length < 3) return '';
  const nodes = (w.workflow as any)?.nodes;
  if (!Array.isArray(nodes)) return '';
  const node = nodes.find((n: any) => String(n.id) === String(path[0]));
  if (!node) return '';
  const wv = node.widgets_values;
  if (!Array.isArray(wv)) return '';
  const val = wv[Number(path[2])];
  return typeof val === 'string' ? val : '';
}
function promptForWorkflow(w: WorkflowProfile | null | undefined): string {
  if (!w) return DEFAULT_PROMPT;
  if (typeof w.lastPositivePrompt === 'string') return w.lastPositivePrompt;
  return extractDefaultPositive(w) || DEFAULT_PROMPT;
}
function negForWorkflow(w: WorkflowProfile | null | undefined): string {
  if (!w) return '';
  if (typeof w.lastNegativePrompt === 'string') return w.lastNegativePrompt;
  return '';
}

export function GeneratePanel({
  health,
  workflows,
  config,
  setMessage,
  onAfterGenerate,
}: Props) {
  void config;
  const activeWorkflowId = health?.activeWorkflow?.id;
  const activeWorkflow = workflows.find((w) => w.id === activeWorkflowId) ?? null;

  const [testPrompt, setTestPrompt] = useState(() => promptForWorkflow(activeWorkflow));
  const [testNegative, setTestNegative] = useState(() => negForWorkflow(activeWorkflow));

  useEffect(() => {
    setTestPrompt(promptForWorkflow(activeWorkflow));
    setTestNegative(negForWorkflow(activeWorkflow));
  }, [activeWorkflowId]);

  const [testing, setTesting] = useState(false);
  const [queue, setQueue] = useState(0);
  const [repeatCount, setRepeatCount] = useState(1);
  // 本机历史已移除：history 仅用于本次会话的生成记录（大图导航用），不再持久化
  const [history, setHistory] = useState<GenRecord[]>([]);
  const [current, setCurrent] = useState<GenRecord | null>(null);
  // 一次性清理旧版 localStorage 里的本机历史（其图片文件早已被清理，留着只会显示裂图）
  useEffect(() => { try { localStorage.removeItem(LS_HISTORY); } catch {} }, []);
  const [lightboxIdx, setLightboxIdx] = useState(-1);
  const [genLogs, setGenLogs] = useState<GenLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [genLogsError, setGenLogsError] = useState('');
  const [historyTab, setHistoryTab] = useState<'server' | 'gallery'>('gallery');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  // 缩略图加载失败的日志（文件已缺失），显示「已清理」占位而非破图
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(new Set());

  const [lightbox, setLightbox] = useState(false);
  const [imageMeta, setImageMeta] = useState<ImageMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaExpanded, setMetaExpanded] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [tagPanelOpen, setTagPanelOpen] = useState(false);
  const [negTagPanelOpen, setNegTagPanelOpen] = useState(false);

  const ks = extractKsamplerParams(activeWorkflow);
  const latent = extractLatentParams(activeWorkflow);
  const noWorkflow = !activeWorkflowId;

  function insertTagToField(
    value: string,
    textareaClass: string,
    currentText: string,
    setText: (v: string) => void,
  ) {
    const ta = document.querySelector('textarea.' + textareaClass) as HTMLTextAreaElement | null;
    if (!ta) {
      setText(currentText.trim() ? currentText.trim() + ', ' + value : value);
      return;
    }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = currentText.slice(0, start);
    const after = currentText.slice(end);
    const needsComma = before.length > 0 && !before.endsWith(',') && !before.endsWith(' ') && !before.endsWith(', ');
    const insert = needsComma ? ', ' + value : (before.length > 0 ? ' ' + value : value);
    setText(before + insert + after);
    setTimeout(() => {
      ta.focus();
      const pos = before.length + insert.length;
      ta.setSelectionRange(pos, pos);
    }, 0);
  }

  async function testGenerate() {
    if (activeWorkflowId) {
      try {
        await api(`/api/workflows/${encodeURIComponent(activeWorkflowId)}/prompts`, {
          method: 'PATCH', body: JSON.stringify({ positive: testPrompt, negative: testNegative })
        });
      } catch { /* 存档失败不阻塞生图 */ }
    }
    const total = repeatCount;
    setQueue(total);
    for (let i = 0; i < total; i++) {
      setTesting(true);
      setMessage(total > 1 ? '正在生图（' + (i + 1) + '/' + total + '），请等待...' : '正在生图，请等待...');
      try {
        const result = await api<{ ok: boolean; imageUrl?: string; result?: string; error?: string }>(
          '/api/tavo/generate',
          { method: 'POST', body: JSON.stringify({ prompt: testPrompt, negativePrompt: testNegative, force: true }) }
        );
        const genKs = extractKsamplerParams(activeWorkflow);
        const genLat = extractLatentParams(activeWorkflow);
        const genModel = extractModelName(activeWorkflow);
        const params: GenParams = {
          seed: genKs?.seed !== undefined ? String(genKs.seed) : undefined,
          steps: genKs?.steps,
          cfg: genKs?.cfg,
          sampler: genKs?.sampler,
          scheduler: genKs?.scheduler,
          width: genLat?.width,
          height: genLat?.height,
          modelName: genModel || undefined,
        };
        const rec: GenRecord = {
          url: result.imageUrl ?? '', prompt: testPrompt, negative: testNegative,
          workflowName: activeWorkflow?.name ?? '', createdAt: new Date().toISOString(),
          params,
        };
        setHistory((h) => [rec, ...h].slice(0, 24));
        setCurrent(rec);
        // refresh history params from image metadata (actual seed/size after randomize)
        try {
          const fname = filenameFromUrl(result.imageUrl ?? '');
          if (fname && /\.(png|jpe?g|webp)$/i.test(fname)) {
            const meta = await api<ImageMeta & { ok?: boolean }>(`/api/images/${encodeURIComponent(fname)}/metadata`);
            if (meta && (meta.seed != null || meta.steps != null || meta.model)) {
              const patched: GenRecord = {
                ...rec,
                params: {
                  ...rec.params,
                  seed: meta.seed != null ? String(meta.seed) : rec.params?.seed,
                  steps: meta.steps ?? rec.params?.steps,
                  cfg: meta.cfg ?? rec.params?.cfg,
                  sampler: meta.sampler ?? rec.params?.sampler,
                  scheduler: meta.scheduler ?? rec.params?.scheduler,
                  width: meta.width ?? rec.params?.width,
                  height: meta.height ?? rec.params?.height,
                  modelName: meta.model || rec.params?.modelName,
                },
              };
              setCurrent(patched);
              setHistory((h) => h.map((item, idx) => (idx === 0 ? patched : item)));
              setImageMeta({ ...meta, hasMetadata: meta.hasMetadata !== false });
            }
          }
        } catch { /* ignore meta patch errors */ }
        setMessage(total > 1 ? '生成完成（' + (i + 1) + '/' + total + '）' : '生成完成！');
        await onAfterGenerate();
        void loadGenLogs();
      } catch (error) {
        setMessage('生成失败：' + (error instanceof Error ? error.message : '未知错误'));
        setQueue(0); setTesting(false);
        return;
      } finally {
        setQueue((q) => Math.max(0, q - 1));
      }
    }
    setTesting(false);
  }

  function flash(setter: (b: boolean) => void, ms = 1500) {
    setter(true);
    setTimeout(() => setter(false), ms);
  }

  async function copyUrl() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.url);
      flash(setCopied);
    } catch { setMessage('复制失败，请手动复制'); }
  }

  async function copyPrompt() {
    const full = testNegative.trim() ? '正面: ' + testPrompt + '\n负面: ' + testNegative : testPrompt;
    try {
      await navigator.clipboard.writeText(full);
      flash(setCopiedPrompt);
    } catch { setMessage('复制提示词失败'); }
  }

  function clearPrompt() { setTestPrompt(''); setTestNegative(''); }
  function resetDefault() { setTestPrompt(extractDefaultPositive(activeWorkflow) || DEFAULT_PROMPT); }
  function resetDefaultNegative() { setTestNegative(''); setMessage('负面提示词已恢复默认（Pony 工作流自动使用固定负面词）'); }

  async function switchWorkflow(newId: string) {
    if (!newId || newId === activeWorkflowId || testing) return;
    if (activeWorkflowId) {
      try {
        await api(`/api/workflows/${encodeURIComponent(activeWorkflowId)}/prompts`, {
          method: 'PATCH', body: JSON.stringify({ positive: testPrompt, negative: testNegative })
        });
      } catch { /* ignore */ }
    }
    try {
      await api(`/api/workflows/${encodeURIComponent(newId)}/activate`, { method: 'POST' });
      setMessage('已切换工作流');
      await onAfterGenerate();
    } catch (e) {
      setMessage('切换工作流失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }

  
  function downloadImg(url: string) {
    const a = document.createElement('a');
    a.href = url;
    a.download = url.split('/').pop() || 'image.png';
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(false);
      if (e.key === 'ArrowLeft' && history.length > 1) {
        setLightboxIdx((prev) => {
          const cur = prev >= 0 ? prev : Math.max(0, history.findIndex((r) => r.url === current?.url));
          const next = cur > 0 ? cur - 1 : history.length - 1;
          setCurrent(history[next]);
          return next;
        });
      }
      if (e.key === 'ArrowRight' && history.length > 1) {
        setLightboxIdx((prev) => {
          const cur = prev >= 0 ? prev : Math.max(0, history.findIndex((r) => r.url === current?.url));
          const next = cur < history.length - 1 ? cur + 1 : 0;
          setCurrent(history[next]);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, history, current?.url]);

function filenameFromUrl(url: string): string {
    try {
      const u = url.startsWith('http') ? new URL(url) : new URL(url, apiBase || 'http://127.0.0.1:7861');
      const parts = u.pathname.split('/').filter(Boolean);
      return decodeURIComponent(parts[parts.length - 1] || '');
    } catch {
      const parts = String(url || '').split(/[\/\\]/);
      return decodeURIComponent(parts[parts.length - 1] || '');
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      if (!current?.url) { setImageMeta(null); return; }
      const filename = filenameFromUrl(current.url);
      if (!filename || !/\.(png|jpe?g|webp)$/i.test(filename)) {
        // 回退：至少展示生图时记录的提示词/参数
        setImageMeta({
          model: current.params?.modelName,
          positivePrompt: current.prompt,
          negativePrompt: current.negative,
          width: current.params?.width,
          height: current.params?.height,
          seed: current.params?.seed !== undefined ? Number(current.params.seed) : undefined,
          steps: current.params?.steps,
          cfg: current.params?.cfg,
          sampler: current.params?.sampler,
          scheduler: current.params?.scheduler,
          hasMetadata: false,
        });
        return;
      }
      setMetaLoading(true);
      try {
        const data = await api<ImageMeta & { ok?: boolean }>(`/api/images/${encodeURIComponent(filename)}/metadata`);
        if (cancelled) return;
        setImageMeta({
          ...data,
          // 解析失败时用本地记录补齐提示词
          positivePrompt: data.positivePrompt || current.prompt,
          negativePrompt: data.negativePrompt || current.negative,
          model: data.model || current.params?.modelName,
        });
      } catch {
        if (cancelled) return;
        setImageMeta({
          model: current.params?.modelName,
          positivePrompt: current.prompt,
          negativePrompt: current.negative,
          width: current.params?.width,
          height: current.params?.height,
          seed: current.params?.seed !== undefined ? Number(current.params.seed) : undefined,
          steps: current.params?.steps,
          cfg: current.params?.cfg,
          sampler: current.params?.sampler,
          scheduler: current.params?.scheduler,
          hasMetadata: false,
        });
      } finally {
        if (!cancelled) setMetaLoading(false);
      }
    }
    void loadMeta();
    return () => { cancelled = true; };
  }, [current?.url]);

  async function loadGenLogs(silent = false) {
    if (!silent) setLogsLoading(true);
    if (!silent) setGenLogsError('');
    try {
      // 不带 limit → 服务端返回全部日志（无条数上限）
      const data = await api<GenLogEntry[] | { ok?: boolean; error?: string }>('/api/gen-logs');
      if (!Array.isArray(data)) {
        setGenLogs([]);
        setGenLogsError((data as any)?.error ? String((data as any).error) : '日志接口返回格式异常');
        return;
      }
      setGenLogs(data);
      if (data.length === 0) {
        // keep empty state, but not an error
      }
    } catch (e) {
      setGenLogs([]);
      setGenLogsError(e instanceof Error ? e.message : '加载生图日志失败（请确认中转服务已启动）');
    } finally {
      setLogsLoading(false);
    }
  }

  async function clearGenLogs() {
    if (!confirm('确定清空服务端生图日志吗？')) return;
    try {
      await api('/api/gen-logs', { method: 'DELETE' });
      setGenLogs([]);
      setMessage('生图日志已清空');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '清空日志失败');
    }
  }

  // 有请求就立刻显示：SSE 推送 + 进入页面拉一次
  useEffect(() => {
    void loadGenLogs();
    let es: EventSource | null = null;
    try {
      const url = (apiBase || '') + '/api/gen-logs/stream';
      es = new EventSource(url);
      es.addEventListener('logs', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data);
          if (Array.isArray(data)) {
            // SSE 只推最新一批（默认 100 条）。按 id 合并，避免顶掉已加载的更早日志。
            setGenLogs((prev) => {
              const merged = new Map<string, GenLogEntry>();
              for (const item of data as GenLogEntry[]) if (item?.id) merged.set(item.id, item);
              for (const item of prev) if (item?.id && !merged.has(item.id)) merged.set(item.id, item);
              return Array.from(merged.values()).sort(
                (a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()
              );
            });
            setGenLogsError('');
          }
        } catch {}
      });
      es.onerror = () => {
        // 连接断开时不刷屏，保留已有列表；稍后浏览器会自动重连
      };
    } catch {
      // EventSource 不可用时退回手动/进入页加载
    }
    return () => {
      try { es?.close(); } catch {}
    };
  }, []);

  useEffect(() => {
    if (historyTab === 'server') void loadGenLogs();
  }, [historyTab]);

  function paramsLine(rec: GenRecord) {
    const p = rec.params;
    const parts: string[] = [];
    if (p?.modelName) parts.push(p.modelName);
    if (p?.width && p?.height) parts.push(p.width + '×' + p.height);
    if (p?.steps) parts.push('steps:' + p.steps);
    if (p?.cfg) parts.push('cfg:' + p.cfg);
    if (p?.sampler) parts.push(p.sampler + (p.scheduler ? '/' + p.scheduler : ''));
    return parts.length > 0 ? parts.join(' | ') : '';
  }

  return (
    <>
      <div className="generateLayout">
        <article className="panel wide">
          <div className="panelHeader">
            <span className="title"><span className="icon">✦</span>测试生图</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select
                value={activeWorkflowId ?? ''}
                onChange={(e) => void switchWorkflow(e.target.value)}
                disabled={testing}
              >
                <option value="" disabled>选择工作流</option>
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <small>{activeWorkflow ? (ks ? ks.steps + '步 CFG ' + ks.cfg + ' ' + ks.sampler : '') : '未选工作流'}</small>
            </div>
          </div>

          <div className="promptTools" style={{ marginTop: 0 }}>
            <span className="fieldLabel">正面提示词</span>
            <div className="miniBtns">
              <button type="button" className="ghost" onClick={resetDefault}>恢复默认</button>
              <button type="button" className="ghost" onClick={clearPrompt}>清空</button>
            </div>
          </div>
          <textarea
            value={testPrompt}
            onChange={(e) => setTestPrompt(e.target.value)}
            rows={4}
            placeholder="输入提示词..."
            className="promptTextarea genPrompt"
            style={{ minHeight: 150 }}
          />

          {/* 正面提示词快捷标签 */}
          <div className="tagPanel">
            <button
              type="button"
              className={'tagToggle' + (tagPanelOpen ? ' open' : '')}
              onClick={() => setTagPanelOpen(!tagPanelOpen)}
            >
              <span>{tagPanelOpen ? '▾' : '▸'} 正面提示词标签</span>
              <small>{tagPanelOpen ? '收起' : '展开快捷标签'}</small>
            </button>
            {tagPanelOpen && (
              <div className="tagPanelBody">
                <div className="tagGroups">
                  {TAG_CATEGORIES.map((cat) => (
                    <div className="tagGroup" key={cat}>
                      <span className="tagCatLabel">{cat}</span>
                      <div className="tagChips">
                        {PROMPT_TAGS.filter((t) => t.category === cat).map((tag) => (
                          <button
                            type="button"
                            key={tag.value}
                            className="tagChip"
                            onClick={() => insertTagToField(tag.value, 'genPrompt', testPrompt, setTestPrompt)}
                            title={'插入: ' + tag.value}
                          >
                            {tag.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="promptTools" style={{ marginTop: 14 }}>
            <span className="fieldLabel">负面提示词（可选）</span>
            <div className="miniBtns">
              <button type="button" className="ghost" onClick={resetDefaultNegative}>恢复默认</button>
              <button type="button" className="ghost" onClick={() => { setTestNegative(''); setTestPrompt(''); }}>清空</button>
            </div>
          </div>
          <textarea
            value={testNegative}
            onChange={(e) => setTestNegative(e.target.value)}
            rows={2}
            placeholder="负面提示词"
            className="promptTextarea genNegPrompt"
            style={{ minHeight: 70 }}
          />

          {/* 负面提示词快捷标签 */}
          <div className="tagPanel">
            <button
              type="button"
              className={'tagToggle neg' + (negTagPanelOpen ? ' open' : '')}
              onClick={() => setNegTagPanelOpen(!negTagPanelOpen)}
            >
              <span>{negTagPanelOpen ? '▾' : '▸'} 负面提示词标签</span>
              <small>{negTagPanelOpen ? '收起' : '展开快捷标签'}</small>
            </button>
            {negTagPanelOpen && (
              <div className="tagPanelBody neg">
                <div className="tagGroups">
                  {NEG_CATEGORIES.map((cat) => (
                    <div className="tagGroup" key={cat}>
                      <span className="tagCatLabel neg">{cat}</span>
                      <div className="tagChips">
                        {NEG_TAGS.filter((t) => t.category === cat).map((tag) => (
                          <button
                            type="button"
                            key={tag.value}
                            className="tagChip neg"
                            onClick={() => insertTagToField(tag.value, 'genNegPrompt', testNegative, setTestNegative)}
                            title={'插入: ' + tag.value}
                          >
                            {tag.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="btnRow" style={{ marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="primary" onClick={testGenerate} disabled={noWorkflow || testing}>
              {testing ? '◆ 生成中' + (queue > 1 ? ' (' + queue + ')' : '') + '...' : (repeatCount > 1 ? '▶ 连发 ' + repeatCount + ' 张' : '▶ 生成测试图')}
            </button>
            <label className="repeatSelect">
              <span>连发</span>
              <select value={repeatCount} onChange={(e) => setRepeatCount(Number(e.target.value))} disabled={testing}>
                <option value={1}>1 张</option>
                <option value={2}>2 张</option>
                <option value={3}>3 张</option>
                <option value={4}>4 张</option>
              </select>
            </label>
            <button className="secondary" onClick={copyPrompt}>
              {copiedPrompt ? '✓ 已复制' : '⧉ 复制提示词'}
            </button>
          </div>

          {current && (
            <div className="previewBox">
              <img
                src={current.url}
                alt="生成结果"
                className="previewImg"
                onClick={() => { setLightbox(true); setLightboxIdx(history.findIndex((r) => r.url === current?.url)); }}
                style={{ cursor: 'zoom-in' }}
              />

              <div className="previewMeta">
                <small>{new Date(current.createdAt).toLocaleString()} · {current.workflowName}</small>
                {paramsLine(current) && <small className="paramsLine">{paramsLine(current)}</small>}
              </div>
              <div className="imageMetaCard">
                <div className="imageMetaHeader">
                  <span className="imageMetaTitle">图片元数据</span>
                  <div className="imageMetaHeaderActions">
                    {metaLoading && <small className="muted">解析中...</small>}
                    {!metaLoading && imageMeta?.hasMetadata === false && <small className="muted">PNG 未含元数据，显示本次请求参数</small>}
                    {!metaLoading && imageMeta?.hasMetadata && <small className="muted">已从图片解析</small>}
                    <button type="button" className="ghost" onClick={() => setMetaExpanded((v) => !v)}>
                      {metaExpanded ? '收起' : '展开'}
                    </button>
                  </div>
                </div>
                {metaExpanded && (
                  <div className="imageMetaBody">
                    <div className="imageMetaGrid">
                      <div className="imageMetaField"><span className="k">模型</span><span className="v">{imageMeta?.model || '-'}</span></div>
                      <div className="imageMetaField"><span className="k">VAE</span><span className="v">{imageMeta?.vae || '-'}</span></div>
                      <div className="imageMetaField"><span className="k">尺寸</span><span className="v">{imageMeta?.width && imageMeta?.height ? `${imageMeta.width}×${imageMeta.height}` : '-'}</span></div>
                      <div className="imageMetaField"><span className="k">Seed</span><span className="v mono">{imageMeta?.seed ? String(imageMeta.seed) : '-'}</span></div>
                      <div className="imageMetaField"><span className="k">Steps</span><span className="v">{imageMeta?.steps || '-'}</span></div>
                      <div className="imageMetaField"><span className="k">CFG</span><span className="v">{imageMeta?.cfg || '-'}</span></div>
                      <div className="imageMetaField"><span className="k">采样器</span><span className="v">{imageMeta?.sampler ? `${imageMeta.sampler}${imageMeta.scheduler ? ' / ' + imageMeta.scheduler : ''}` : '-'}</span></div>
                      <div className="imageMetaField"><span className="k">Denoise</span><span className="v">{imageMeta?.denoise ?? '-'}</span></div>
                      <div className="imageMetaField full"><span className="k">LoRA</span><span className="v">{imageMeta?.loras && imageMeta.loras.length ? imageMeta.loras.join(', ') : '-'}</span></div>
                    </div>
                    <div className="imageMetaPrompt">
                      <div className="imageMetaField full">
                        <span className="k">正面提示词</span>
                        <p className="v prompt">{imageMeta?.positivePrompt || current.prompt || '(空)'}</p>
                      </div>
                      <div className="imageMetaField full">
                        <span className="k">负面提示词</span>
                        <p className="v prompt">{imageMeta?.negativePrompt || current.negative || '(空)'}</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="previewActions">
                <button className="secondary" onClick={copyUrl}>
                  {copied ? '✓ 已复制' : '⧉ 复制URL'}
                </button>
                <button className="secondary" onClick={() => downloadImg(current.url)}>⬇ 下载</button>
                <button className="secondary" onClick={() => { setLightbox(true); setLightboxIdx(history.findIndex((r) => r.url === current?.url)); }}>⤢ 查看大图</button>
                <a
                  className="secondary"
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 38 }}
                >↗ 新窗口打开</a>
              </div>
            </div>
          )}
          <div className="historyLogPanel">
            <div className="panelHeader" style={{ marginTop: 8 }}>
              <span className="title"><span className="icon">▣</span>生图历史 / 日志</span>
              <small>服务端解析日志 + 图片画廊，都在生图页</small>
            </div>
            <div className="historyTabs">
              <button type="button" className={'tab' + (historyTab === 'server' ? ' active' : '')} onClick={() => setHistoryTab('server')}>
                生图日志（{genLogs.length}）
              </button>
              <button type="button" className={'tab' + (historyTab === 'gallery' ? ' active' : '')} onClick={() => setHistoryTab('gallery')}>
                图片画廊
              </button>
              {historyTab === 'server' ? (
                <>
                  <button type="button" className="ghost" onClick={() => void loadGenLogs()} disabled={logsLoading}>{logsLoading ? '刷新中...' : '刷新日志'}</button>
                  <button type="button" className="ghost deleteHint" onClick={() => void clearGenLogs()} disabled={genLogs.length === 0}>清空日志</button>
                </>
              ) : (
                <small className="muted" style={{ marginLeft: 'auto' }}>服务端全部图片 · 自动刷新</small>
              )}
            </div>

            {historyTab === 'server' && (
              
              <div className="logList compact">
                {genLogsError && <p className="error">日志加载失败：{genLogsError}</p>}
                {genLogs.length === 0 && !logsLoading && !genLogsError && <p className="muted">还没有服务端生图日志。只要有生图请求就会立刻出现（生成中 → 完成后补全参数）。</p>}
                {genLogs.map((log) => {
                  const open = expandedLogId === log.id;
                  const thumb = log.imageFilename ? `${apiBase}/images/${log.imageFilename}` : '';
                  const isPending = log.status === 'pending';
                  const fileGone = !!log.imageFilename && log.fileExists === false; // 服务端已确认文件缺失
                  const isBroken = !!log.imageFilename && brokenThumbs.has(log.imageFilename);
                  const noThumb = fileGone || isBroken;
                  return (
                    <div className={'logEntry' + (isPending ? ' pending' : log.status === 'failed' ? ' failed' : '')} key={log.id}>
                      <div className="logHeader" onClick={() => setExpandedLogId(open ? null : log.id)} style={{ cursor: 'pointer' }}>
                        {thumb && !noThumb ? (
                        <img
                          src={thumb}
                          alt=""
                          className="logThumb"
                          onError={() => { if (log.imageFilename) setBrokenThumbs((prev) => new Set(prev).add(log.imageFilename)); }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (fileGone) return; // 文件已清理，不再打开大图
                            setCurrent({
                              url: thumb,
                              prompt: log.positivePrompt || '',
                              negative: log.negativePrompt || '',
                              workflowName: log.workflowName || '',
                              createdAt: log.time,
                              params: {
                                modelName: log.model,
                                width: log.width,
                                height: log.height,
                                seed: log.seed,
                                steps: log.steps,
                                cfg: log.cfg,
                                sampler: log.sampler,
                                scheduler: log.scheduler,
                              },
                            });
                            setImageMeta({
                              model: log.model,
                              vae: log.vae,
                              loras: log.loras || [],
                              positivePrompt: log.positivePrompt || '',
                              negativePrompt: log.negativePrompt || '',
                              width: log.width,
                              height: log.height,
                              batchSize: log.batchSize,
                              seed: log.seed,
                              steps: log.steps,
                              cfg: log.cfg,
                              sampler: log.sampler,
                              scheduler: log.scheduler,
                              denoise: log.denoise,
                              hasMetadata: true,
                              imageFilename: log.imageFilename,
                            });
                            setMetaExpanded(true);
                            setLightboxIdx(-1);
                            setLightbox(true);
                          }}
                          title="点击查看大图"
                        />
                      ) : (
                        <div className={"logThumb pending" + (isPending ? ' busy' : '')} title={noThumb ? '图片文件已被清理' : (isPending ? '生成中' : '无图')}>
                          {noThumb ? '已清理' : (isPending ? '…' : '-')}
                        </div>
                      )}
                        <span className="logTime">{new Date(log.time).toLocaleString()}</span>
                        <span className="logWorkflow">{log.workflowName || '-'}{log.status === 'pending' ? ' · 生成中' : log.status === 'failed' ? ' · 失败' : ''}</span>
                        <span className="logModel" title={log.model}>{log.model || '未知模型'}</span>
                        <span className="logDims">{log.width}×{log.height}</span>
                        <span className="logSampler">{log.sampler}/{log.scheduler} · {log.steps}步 CFG{log.cfg}</span>
                        <span className="logToggle">{open ? '▾' : '▸'}</span>
                      </div>
                      {open && (
                        <div className="logDetail">
                          <div className="imageMetaGrid">
                            <div className="imageMetaField"><span className="k">模型</span><span className="v">{log.model || '-'}</span></div>
                            <div className="imageMetaField"><span className="k">VAE</span><span className="v">{log.vae || '-'}</span></div>
                            <div className="imageMetaField"><span className="k">尺寸</span><span className="v">{log.width}×{log.height}</span></div>
                            <div className="imageMetaField"><span className="k">Seed</span><span className="v mono">{log.seed || '-'}</span></div>
                            <div className="imageMetaField"><span className="k">Steps</span><span className="v">{log.steps || '-'}</span></div>
                            <div className="imageMetaField"><span className="k">CFG</span><span className="v">{log.cfg || '-'}</span></div>
                            <div className="imageMetaField"><span className="k">采样器</span><span className="v">{log.sampler || '-'}{log.scheduler ? ' / ' + log.scheduler : ''}</span></div>
                            <div className="imageMetaField"><span className="k">Denoise</span><span className="v">{log.denoise ?? '-'}</span></div>
                            <div className="imageMetaField full"><span className="k">LoRA</span><span className="v">{log.loras?.length ? log.loras.join(', ') : '-'}</span></div>
                          </div>
                          <div className="imageMetaPrompt" style={{ marginTop: 10 }}>
                            <div className="imageMetaField full"><span className="k">正面提示词</span><p className="v prompt">{log.positivePrompt || '(空)'}</p></div>
                            <div className="imageMetaField full"><span className="k">负面提示词</span><p className="v prompt">{log.negativePrompt || '(空)'}</p></div>
                          </div>
                          <div className="btnRow" style={{ marginTop: 10 }}>
                            <button type="button" className="secondary" onClick={() => {
                              if (fileGone) return; // 文件已清理，不再打开大图
                              setCurrent({
                                url: thumb,
                                prompt: log.positivePrompt || '',
                                negative: log.negativePrompt || '',
                                workflowName: log.workflowName || '',
                                createdAt: log.time,
                                params: {
                                  modelName: log.model,
                                  width: log.width,
                                  height: log.height,
                                  seed: log.seed,
                                  steps: log.steps,
                                  cfg: log.cfg,
                                  sampler: log.sampler,
                                  scheduler: log.scheduler,
                                },
                              });
                              setImageMeta({
                                model: log.model,
                                vae: log.vae,
                                loras: log.loras || [],
                                positivePrompt: log.positivePrompt || '',
                                negativePrompt: log.negativePrompt || '',
                                width: log.width,
                                height: log.height,
                                batchSize: log.batchSize,
                                seed: log.seed,
                                steps: log.steps,
                                cfg: log.cfg,
                                sampler: log.sampler,
                                scheduler: log.scheduler,
                                denoise: log.denoise,
                                hasMetadata: true,
                                imageFilename: log.imageFilename,
                              });
                              setMetaExpanded(true);
                              setLightboxIdx(-1);
                              setLightbox(true);
                            }}>⤢ 查看大图</button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {historyTab === 'gallery' && (
              <div className="galleryEmbed">
                <GalleryPanel setMessage={setMessage} onAfterGenerate={onAfterGenerate} />
              </div>
            )}
          </div>
        </article>
      </div>

      {lightbox && current && (
        <div className="lightbox" onClick={() => setLightbox(false)}>
          <img
            src={current.url}
            alt="大图预览"
            className="lightboxImg"
            onClick={(e) => e.stopPropagation()}
          />
          {history.length > 1 && (
            <>
              <button
                className="lightboxNav lightboxPrev"
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = lightboxIdx > 0 ? lightboxIdx - 1 : history.length - 1;
                  setLightboxIdx(idx);
                  setCurrent(history[idx]);
                }}
              >‹</button>
              <button
                className="lightboxNav lightboxNext"
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = lightboxIdx < history.length - 1 ? lightboxIdx + 1 : 0;
                  setLightboxIdx(idx);
                  setCurrent(history[idx]);
                }}
              >›</button>
            </>
          )}
          {/* metadata side panel - no cover image */}
          <div className="lightboxMetaPanel" onClick={(e) => e.stopPropagation()}>
            <div className="lightboxMetaTitle">元数据</div>
            <div className="lightboxMetaRow"><span>模型</span><b>{imageMeta?.model || current.params?.modelName || '-'}</b></div>
            <div className="lightboxMetaRow"><span>尺寸</span><b>{(imageMeta?.width && imageMeta?.height) ? `${imageMeta.width}×${imageMeta.height}` : (current.params?.width && current.params?.height ? `${current.params.width}×${current.params.height}` : '-')}</b></div>
            <div className="lightboxMetaRow"><span>Seed</span><b className="mono">{imageMeta?.seed || current.params?.seed || '-'}</b></div>
            <div className="lightboxMetaRow"><span>Steps/CFG</span><b>{(imageMeta?.steps || current.params?.steps || '-') + ' / ' + (imageMeta?.cfg || current.params?.cfg || '-')}</b></div>
            <div className="lightboxMetaRow"><span>采样</span><b>{imageMeta?.sampler || current.params?.sampler || '-'}{(imageMeta?.scheduler || current.params?.scheduler) ? ' / ' + (imageMeta?.scheduler || current.params?.scheduler) : ''}</b></div>
            <div className="lightboxMetaRow"><span>LoRA</span><b>{imageMeta?.loras?.length ? imageMeta.loras.join(', ') : '-'}</b></div>
            <div className="lightboxMetaPrompt"><span>正面</span><p>{imageMeta?.positivePrompt || current.prompt || '(空)'}</p></div>
            <div className="lightboxMetaPrompt"><span>负面</span><p>{imageMeta?.negativePrompt || current.negative || '(空)'}</p></div>
          </div>
          {paramsLine(current) && <div className="lightboxParams">{paramsLine(current)}</div>}
          <button className="lightboxClose" onClick={() => setLightbox(false)}>✕</button>
          <small className="lightboxHint">点击空白或按 Esc 关闭 · ← → 切换</small>
        </div>
      )}

      </>
  );
}

