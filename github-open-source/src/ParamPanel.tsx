import { useEffect, useMemo, useState } from 'react';
import { api } from './lib';

// ===== 已知节点 widgets 语义表（增强渲染）=====
type WidgetKind = 'number' | 'slider' | 'text' | 'textarea' | 'select' | 'seed' | 'checkbox' | 'json' | 'readonly';

interface WidgetSpec {
  name: string;
  kind: WidgetKind;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

const NODE_SPECS: Record<string, WidgetSpec[]> = {
  CheckpointLoaderSimple: [{ name: 'ckpt_name', kind: 'text', placeholder: '模型文件名' }],
  UNETLoader: [
    { name: 'unet_name', kind: 'text', placeholder: 'UNET 模型' },
    { name: 'weight_dtype', kind: 'text', placeholder: 'weight dtype' },
  ],
  CLIPLoader: [
    { name: 'clip_name', kind: 'text', placeholder: 'CLIP 模型' },
    { name: 'type', kind: 'text', placeholder: 'type' },
  ],
  VAELoader: [{ name: 'vae_name', kind: 'text', placeholder: 'VAE 文件名' }],
  UpscaleModelLoader: [{ name: 'model_name', kind: 'text', placeholder: '放大模型文件名' }],
  CLIPTextEncode: [{ name: 'text', kind: 'textarea', placeholder: '提示词' }],
  CLIPSetLastLayer: [{ name: 'stop_at_clip_layer', kind: 'number', min: -24, max: 0, step: 1 }],
  EmptyLatentImage: [
    { name: 'width', kind: 'number', min: 64, max: 4096, step: 8 },
    { name: 'height', kind: 'number', min: 64, max: 4096, step: 8 },
    { name: 'batch_size', kind: 'number', min: 1, max: 16, step: 1 },
  ],
  KSampler: [
    { name: 'seed', kind: 'seed' },
    { name: 'control_after_generate', kind: 'select', options: ['fixed', 'increment', 'decrement', 'randomize'] },
    { name: 'steps', kind: 'slider', min: 1, max: 100, step: 1 },
    { name: 'cfg', kind: 'slider', min: 0, max: 30, step: 0.1 },
    { name: 'sampler_name', kind: 'text', placeholder: 'sampler' },
    { name: 'scheduler', kind: 'text', placeholder: 'scheduler' },
    { name: 'denoise', kind: 'slider', min: 0, max: 1, step: 0.01 },
  ],
  KSamplerAdvanced: [
    { name: 'add_noise', kind: 'select', options: ['enable', 'disable'] },
    { name: 'noise_seed', kind: 'seed' },
    { name: 'control_after_generate', kind: 'select', options: ['fixed', 'increment', 'decrement', 'randomize'] },
    { name: 'steps', kind: 'slider', min: 1, max: 100, step: 1 },
    { name: 'cfg', kind: 'slider', min: 0, max: 30, step: 0.1 },
    { name: 'sampler_name', kind: 'text' },
    { name: 'scheduler', kind: 'text' },
    { name: 'start_at_step', kind: 'number', min: 0, max: 100, step: 1 },
    { name: 'end_at_step', kind: 'number', min: 0, max: 100, step: 1 },
    { name: 'return_with_leftover_noise', kind: 'select', options: ['enable', 'disable'] },
  ],
  SaveImage: [{ name: 'filename_prefix', kind: 'text', placeholder: '保存文件名前缀' }],
  LoraLoader: [
    { name: 'lora_name', kind: 'text', placeholder: 'LoRA 文件名' },
    { name: 'strength_model', kind: 'slider', min: -2, max: 2, step: 0.05 },
    { name: 'strength_clip', kind: 'slider', min: -2, max: 2, step: 0.05 },
  ],
  'LoraLoader|pysssss': [
    { name: 'lora_name', kind: 'text' },
    { name: 'strength_model', kind: 'slider', min: -2, max: 2, step: 0.05 },
    { name: 'strength_clip', kind: 'slider', min: -2, max: 2, step: 0.05 },
  ],
  LoraLoaderModelOnly: [
    { name: 'lora_name', kind: 'text' },
    { name: 'strength_model', kind: 'slider', min: -2, max: 2, step: 0.05 },
  ],
  ImageUpscaleWithModel: [],
  VAEDecode: [],
};

const NODE_TITLES: Record<string, string> = {
  CheckpointLoaderSimple: '大模型加载',
  UNETLoader: 'UNET 加载',
  CLIPLoader: 'CLIP 加载',
  VAELoader: 'VAE 加载',
  UpscaleModelLoader: '放大模型加载',
  CLIPTextEncode: '提示词编码',
  CLIPSetLastLayer: 'CLIP 层截断',
  EmptyLatentImage: '空白画布尺寸',
  KSampler: '采样器',
  KSamplerAdvanced: '采样器 (高级)',
  SaveImage: '保存图片',
  LoraLoader: 'LoRA 加载',
  'LoraLoader|pysssss': 'LoRA 加载 (pysssss)',
  LoraLoaderModelOnly: 'LoRA 加载 (Model Only)',
  'Power Lora Loader (rgthree)': 'Power LoRA 加载',
  ImageUpscaleWithModel: '模型放大',
  VAEDecode: 'VAE 解码',
};

const LORA_COMPLEX_TYPES = new Set(['Power Lora Loader (rgthree)']);

interface ComfyNode {
  id: number | string;
  type: string;
  widgets_values?: unknown[];
  title?: string;
  properties?: Record<string, unknown>;
  inputs?: Array<{ name?: string; widget?: { name?: string } | string }>;
}

interface Props {
  workflow: { id: string; name: string; workflow: { nodes?: ComfyNode[] } } | null;
  apiBase?: string;
  onSaved: () => void;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1e12);
}

function normType(t: string) {
  return String(t || '').replace(/\s+/g, '');
}

function isEmptyNode(n: ComfyNode) {
  return !Array.isArray(n.widgets_values) || n.widgets_values.length === 0;
}

function inferWidgetNames(node: ComfyNode, count: number): string[] {
  const names: string[] = [];
  const inputs = Array.isArray(node.inputs) ? node.inputs : [];
  for (const inp of inputs) {
    if (!inp) continue;
    const w = inp.widget;
    if (typeof w === 'string' && w) names.push(w);
    else if (w && typeof w === 'object' && w.name) names.push(String(w.name));
  }
  while (names.length < count) names.push('param_' + names.length);
  return names.slice(0, count);
}

function inferKind(value: unknown, name: string): WidgetKind {
  const n = name.toLowerCase();
  if (value !== null && typeof value === 'object') return 'json';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') {
    if (n.includes('seed')) return 'seed';
    if (n.includes('step') || n.includes('cfg') || n.includes('denoise') || n.includes('strength')) return 'slider';
    return 'number';
  }
  if (typeof value === 'string') {
    if (n.includes('control') || value === 'randomize' || value === 'fixed' || value === 'increment' || value === 'decrement') {
      return 'select';
    }
    if (n.includes('seed')) return 'seed';
    if (value.length > 80 || n.includes('text') || n.includes('prompt')) return 'textarea';
    return 'text';
  }
  return 'text';
}

function buildSpecs(node: ComfyNode): WidgetSpec[] {
  const t = node.type;
  const known = NODE_SPECS[t] || NODE_SPECS[normType(t)];
  const values = Array.isArray(node.widgets_values) ? node.widgets_values : [];
  if (known && known.length > 0) {
    const specs = [...known];
    const names = inferWidgetNames(node, values.length);
    while (specs.length < values.length) {
      const i = specs.length;
      const val = values[i];
      const name = names[i] || 'param_' + i;
      specs.push({ name, kind: inferKind(val, name) });
    }
    return specs.slice(0, Math.max(values.length, known.length));
  }
  const names = inferWidgetNames(node, values.length);
  return values.map((val, i) => {
    const name = names[i] || 'param_' + i;
    return { name, kind: inferKind(val, name) } as WidgetSpec;
  });
}

function fileName(path: string) {
  return String(path || '').split(/[/\\]/).pop() || path || '(空)';
}

function summarizePowerLora(widgets: unknown[]): string[] {
  const lines: string[] = [];
  for (const slot of widgets) {
    if (slot && typeof slot === 'object' && 'lora' in (slot as any)) {
      const s = slot as any;
      const on = s.on !== false;
      const name = fileName(String(s.lora || ''));
      const strength = Number(s.strength ?? 1);
      lines.push((on ? 'ON' : 'OFF') + ' · ' + name + ' · ' + strength.toFixed(2));
    }
  }
  return lines;
}

export function ParamPanel({ workflow, onSaved }: Props) {
  const allNodes = useMemo(() => {
    if (!workflow?.workflow?.nodes) return [] as ComfyNode[];
    return workflow.workflow.nodes.filter((n) => Array.isArray(n.widgets_values));
  }, [workflow]);

  const [showEmpty, setShowEmpty] = useState(false);
  const [filter, setFilter] = useState('');
  const [expandedJson, setExpandedJson] = useState<Record<string, boolean>>({});

  const nodes = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return allNodes
      .filter((n) => showEmpty || !isEmptyNode(n))
      .filter((n) => {
        if (!q) return true;
        const hay = ((n.title || '') + ' ' + n.type + ' #' + n.id).toLowerCase();
        return hay.includes(q);
      })
      .map((n) => ({ node: n, spec: buildSpecs(n), isLoraComplex: LORA_COMPLEX_TYPES.has(n.type) }));
  }, [allNodes, showEmpty, filter]);

  const widgetsFingerprint = useMemo(() => {
    try {
      return JSON.stringify(allNodes.map((n) => [n.id, n.widgets_values]));
    } catch {
      return String(workflow?.id || '');
    }
  }, [allNodes, workflow?.id]);

  const [drafts, setDrafts] = useState<Record<string, unknown[]>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    const next: Record<string, unknown[]> = {};
    for (const n of allNodes) next[String(n.id)] = [...(n.widgets_values ?? [])];
    setDrafts(next);
    setMsg('');
  }, [workflow?.id, widgetsFingerprint]);

  function setWidget(nodeId: string, index: number, value: unknown) {
    setDrafts((prev) => {
      const cur = [...(prev[nodeId] ?? [])];
      cur[index] = value;
      return { ...prev, [nodeId]: cur };
    });
  }

  function setJsonWidget(nodeId: string, index: number, text: string) {
    try {
      const parsed = JSON.parse(text);
      setWidget(nodeId, index, parsed);
      setMsg('');
    } catch {
      setMsg('JSON 格式无效，请修正后再保存');
    }
  }

  async function saveAll() {
    if (!workflow) return;
    setSaving(true);
    setMsg('');
    try {
      const updates = Object.entries(drafts).map(([nodeId, widgets]) => ({ nodeId, widgets }));
      if (!updates.length) {
        setMsg('没有可保存的参数');
        return;
      }
      await api('/api/workflows/' + encodeURIComponent(workflow.id) + '/nodes', {
        method: 'PATCH',
        body: JSON.stringify({ nodes: updates }),
      });
      setMsg('参数已保存并生效');
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1800);
      onSaved();
    } catch (e) {
      setMsg('保存失败：' + (e instanceof Error ? e.message : '未知错误'));
    } finally {
      setSaving(false);
    }
  }

  function resetAll() {
    const next: Record<string, unknown[]> = {};
    for (const n of allNodes) next[String(n.id)] = [...(n.widgets_values ?? [])];
    setDrafts(next);
    setMsg('');
  }

  const dirty = allNodes.some((node) => {
    const d = drafts[String(node.id)];
    const o = node.widgets_values ?? [];
    if (!d || d.length !== o.length) return true;
    return d.some((v, i) => {
      try {
        return JSON.stringify(v) !== JSON.stringify(o[i]);
      } catch {
        return String(v) !== String(o[i]);
      }
    });
  });

  if (!workflow) {
    return <p className="muted">请先选择工作流</p>;
  }

  if (allNodes.length === 0) {
    return <p className="muted">当前工作流没有带参数的节点（widgets_values 为空）。</p>;
  }

  return (
    <div className="paramPanel">
      <div className="paramToolbar">
        <input
          className="paramFilter"
          placeholder="筛选节点类型 / 标题 / ID..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <label className="paramToggle">
          <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />
          显示无参数节点
        </label>
        <small className="muted">共 {nodes.length} / {allNodes.length} 个节点（含第三方）</small>
      </div>

      {nodes.length === 0 && <p className="muted">没有匹配的节点。</p>}

      {nodes.map(({ node, spec, isLoraComplex }) => {
        const title = node.title || NODE_TITLES[node.type] || NODE_TITLES[normType(node.type)] || node.type;
        const draft = drafts[String(node.id)] ?? node.widgets_values ?? [];
        const thirdParty = !NODE_SPECS[node.type] && !NODE_SPECS[normType(node.type)];

        return (
          <div className={'paramGroup' + (thirdParty ? ' thirdParty' : '')} key={String(node.id)}>
            <div className="paramGroupTitle">
              <strong>{title}</strong>
              <small>#{node.id} · {node.type}{thirdParty ? ' · 第三方' : ''}</small>
            </div>

            {isLoraComplex ? (
              <div className="paramLoraSummary">
                <p className="muted">Power LoRA 请优先在上方「LoRA 强度」面板调节开关与强度。下方为当前槽位摘要：</p>
                <ul>
                  {summarizePowerLora(draft).map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                  {summarizePowerLora(draft).length === 0 && <li className="muted">（未检测到 LoRA 槽位）</li>}
                </ul>
                <details>
                  <summary>高级：编辑原始 widgets JSON</summary>
                  <textarea
                    className="jsonEditor"
                    rows={8}
                    defaultValue={JSON.stringify(draft, null, 2)}
                    onBlur={(e) => {
                      try {
                        const parsed = JSON.parse(e.target.value);
                        if (!Array.isArray(parsed)) throw new Error('需要数组');
                        setDrafts((prev) => ({ ...prev, [String(node.id)]: parsed }));
                        setMsg('');
                      } catch (err) {
                        setMsg('Power LoRA JSON 无效：' + (err instanceof Error ? err.message : '格式错误'));
                      }
                    }}
                  />
                </details>
              </div>
            ) : (
              <div className="paramFields">
                {spec.map((w, i) => {
                  if (draft[i] === undefined && i >= draft.length) return null;
                  const val = draft[i];
                  const key = String(node.id) + '-' + i;
                  if (w.kind === 'json' || (val !== null && typeof val === 'object')) {
                    const open = expandedJson[key];
                    const raw = JSON.stringify(val);
                    return (
                      <label className="field full" key={key}>
                        <span>
                          {w.name}{' '}
                          <button
                            type="button"
                            className="ghost mini"
                            onClick={() => setExpandedJson((p) => ({ ...p, [key]: !open }))}
                          >
                            {open ? '收起' : '展开 JSON'}
                          </button>
                        </span>
                        {open && (
                          <textarea
                            className="jsonEditor"
                            rows={6}
                            defaultValue={JSON.stringify(val, null, 2)}
                            onBlur={(e) => setJsonWidget(String(node.id), i, e.target.value)}
                          />
                        )}
                        {!open && (
                          <code className="jsonPreview">{raw.slice(0, 120)}{raw.length > 120 ? '…' : ''}</code>
                        )}
                      </label>
                    );
                  }
                  if (w.kind === 'checkbox' || typeof val === 'boolean') {
                    return (
                      <label className="field checkbox" key={key}>
                        <span>{w.name}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(val)}
                          onChange={(e) => setWidget(String(node.id), i, e.target.checked)}
                        />
                      </label>
                    );
                  }
                  if (w.kind === 'textarea') {
                    return (
                      <label className="field full" key={key}>
                        <span>{w.name}</span>
                        <textarea
                          rows={4}
                          value={String(val ?? '')}
                          placeholder={w.placeholder}
                          onChange={(e) => setWidget(String(node.id), i, e.target.value)}
                        />
                      </label>
                    );
                  }
                  if (w.kind === 'select') {
                    const options = w.options ?? ['fixed', 'increment', 'decrement', 'randomize'];
                    const cur = String(val ?? '');
                    const opts = options.includes(cur) ? options : [cur, ...options];
                    return (
                      <label className="field" key={key}>
                        <span>{w.name}</span>
                        <select value={cur} onChange={(e) => setWidget(String(node.id), i, e.target.value)}>
                          {opts.map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  if (w.kind === 'slider') {
                    const num = Number(val);
                    const min = w.min ?? -2;
                    const max = w.max ?? 2;
                    const step = w.step ?? 0.05;
                    return (
                      <label className="field" key={key}>
                        <span>
                          {w.name}: <strong>{Number.isFinite(num) ? num : String(val ?? '')}</strong>
                        </span>
                        <input
                          type="range"
                          min={min}
                          max={max}
                          step={step}
                          value={Number.isFinite(num) ? num : 0}
                          onChange={(e) => setWidget(String(node.id), i, Number(e.target.value))}
                        />
                        <input
                          type="number"
                          min={min}
                          max={max}
                          step={step}
                          value={Number.isFinite(num) ? num : ''}
                          onChange={(e) => setWidget(String(node.id), i, Number(e.target.value))}
                        />
                      </label>
                    );
                  }
                  if (w.kind === 'number') {
                    const num = Number(val);
                    return (
                      <label className="field" key={key}>
                        <span>{w.name}</span>
                        <input
                          type="number"
                          min={w.min}
                          max={w.max}
                          step={w.step ?? 1}
                          value={Number.isFinite(num) ? num : ''}
                          onChange={(e) => setWidget(String(node.id), i, Number(e.target.value))}
                        />
                      </label>
                    );
                  }
                  if (w.kind === 'seed') {
                    return (
                      <label className="field" key={key}>
                        <span>{w.name}</span>
                        <div className="seedRow">
                          <input
                            type="text"
                            value={String(val ?? '')}
                            onChange={(e) => setWidget(String(node.id), i, e.target.value)}
                          />
                          <button type="button" className="ghost" onClick={() => setWidget(String(node.id), i, randomSeed())}>
                            随机
                          </button>
                        </div>
                      </label>
                    );
                  }
                  return (
                    <label className="field" key={key}>
                      <span>{w.name}</span>
                      <input
                        type="text"
                        value={String(val ?? '')}
                        placeholder={w.placeholder}
                        onChange={(e) => setWidget(String(node.id), i, e.target.value)}
                      />
                    </label>
                  );
                })}
                {draft.length === 0 && <p className="muted">此节点无 widgets 参数</p>}
              </div>
            )}
          </div>
        );
      })}

      <div className="paramActions sticky">
        <button className={'primary' + (savedFlash ? ' flash' : '')} onClick={saveAll} disabled={saving || !dirty}>
          {saving ? '保存中...' : savedFlash ? '✓ 已保存' : '✓ 保存参数并生效'}
        </button>
        <button className="secondary" onClick={resetAll} disabled={saving || !dirty}>
          放弃修改
        </button>
        {msg && <small className={msg.includes('失败') || msg.includes('无效') ? 'error' : undefined}>{msg}</small>}
      </div>
    </div>
  );
}
