import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib';

type ComfyNode = {
  id: number | string;
  type: string;
  widgets_values?: unknown[];
  title?: string;
};

type PowerSlot = {
  index: number;
  on: boolean;
  lora: string;
  strength: number;
  strengthTwo: number | null;
};

type StandardLora = {
  nodeId: string;
  type: string;
  name: string;
  strengthModel: number;
  strengthClip: number;
  hasClip: boolean;
  widgets: unknown[];
};

interface Props {
  workflow: { id: string; name: string; workflow: { nodes?: ComfyNode[] } } | null;
  onSaved: () => void;
}

function fileName(path: string) {
  return String(path || '').split(/[/\\]/).pop() || path || '(未命名 LoRA)';
}

export function LoraStrengthPanel({ workflow, onSaved }: Props) {
  const nodes = useMemo(() => workflow?.workflow?.nodes || [], [workflow?.id, workflow?.workflow?.nodes]);

  const powerNodes = useMemo(() => {
    return nodes
      .filter((n) => n.type === 'Power Lora Loader (rgthree)' && Array.isArray(n.widgets_values))
      .map((n) => {
        const slots: PowerSlot[] = [];
        (n.widgets_values || []).forEach((slot, index) => {
          if (slot && typeof slot === 'object' && 'lora' in (slot as any)) {
            const s = slot as any;
            slots.push({
              index,
              on: s.on !== false,
              lora: String(s.lora || ''),
              strength: Number(s.strength ?? 1),
              strengthTwo: s.strengthTwo == null ? null : Number(s.strengthTwo),
            });
          }
        });
        return { node: n, slots, widgets: [...(n.widgets_values || [])] };
      })
      .filter((x) => x.slots.length > 0);
  }, [nodes]);

  const standardLoras = useMemo(() => {
    const out: StandardLora[] = [];
    for (const n of nodes) {
      const t = String(n.type || '');
      const norm = t.replace(/\s+/g, '');
      if (!Array.isArray(n.widgets_values)) continue;
      if (norm === 'LoraLoader' || norm === 'LoraLoader|pysssss') {
        const w = n.widgets_values;
        out.push({
          nodeId: String(n.id),
          type: t,
          name: String(w[0] || ''),
          strengthModel: Number(w[1] ?? 1),
          strengthClip: Number(w[2] ?? 1),
          hasClip: true,
          widgets: [...w],
        });
      } else if (norm === 'LoraLoaderModelOnly') {
        const w = n.widgets_values;
        out.push({
          nodeId: String(n.id),
          type: t,
          name: String(w[0] || ''),
          strengthModel: Number(w[1] ?? 1),
          strengthClip: Number(w[1] ?? 1),
          hasClip: false,
          widgets: [...w],
        });
      }
    }
    return out;
  }, [nodes]);

  const loraFingerprint = useMemo(() => {
    try {
      return JSON.stringify({
        p: powerNodes.map((x) => ({ id: x.node.id, w: x.widgets })),
        s: standardLoras.map((x) => ({ id: x.nodeId, w: x.widgets })),
      });
    } catch {
      return String(workflow?.id || '');
    }
  }, [powerNodes, standardLoras, workflow?.id]);

  const [powerDraft, setPowerDraft] = useState<Record<string, unknown[]>>({});
  const [stdDraft, setStdDraft] = useState<Record<string, StandardLora>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const pd: Record<string, unknown[]> = {};
    for (const item of powerNodes) pd[String(item.node.id)] = [...item.widgets];
    setPowerDraft(pd);
    const sd: Record<string, StandardLora> = {};
    for (const item of standardLoras) sd[item.nodeId] = { ...item, widgets: [...item.widgets] };
    setStdDraft(sd);
    setMsg('');
  }, [workflow?.id, loraFingerprint]);

  const total = powerNodes.reduce((n, p) => n + p.slots.length, 0) + standardLoras.length;
  const dirty = useMemo(() => {
    for (const item of powerNodes) {
      const d = powerDraft[String(item.node.id)];
      if (!d) return true;
      try { if (JSON.stringify(d) !== JSON.stringify(item.widgets)) return true; } catch { return true; }
    }
    for (const item of standardLoras) {
      const d = stdDraft[item.nodeId];
      if (!d) return true;
      try { if (JSON.stringify(d.widgets) !== JSON.stringify(item.widgets)) return true; } catch { return true; }
    }
    return false;
  }, [powerNodes, standardLoras, powerDraft, stdDraft]);

  if (!workflow) {
    return <p className="muted">请先选择工作流</p>;
  }
  if (total === 0) {
    return <p className="muted">当前工作流没有 LoRA 节点（支持 Power Lora Loader / LoraLoader）</p>;
  }

  function updatePowerSlot(nodeId: string, slotIndex: number, patch: Partial<PowerSlot>) {
    setPowerDraft((prev) => {
      const widgets = [...(prev[nodeId] || [])];
      const cur = widgets[slotIndex];
      if (!cur || typeof cur !== 'object') return prev;
      widgets[slotIndex] = { ...(cur as any), ...patch };
      return { ...prev, [nodeId]: widgets };
    });
  }

  function updateStd(nodeId: string, patch: Partial<StandardLora>) {
    setStdDraft((prev) => {
      const cur = prev[nodeId];
      if (!cur) return prev;
      const next = { ...cur, ...patch };
      const widgets = [...next.widgets];
      widgets[0] = next.name;
      widgets[1] = next.strengthModel;
      if (next.hasClip) widgets[2] = next.strengthClip;
      next.widgets = widgets;
      return { ...prev, [nodeId]: next };
    });
  }

  async function saveAll() {
    if (!workflow) return;
    setSaving(true);
    setMsg('');
    try {
      const updates: { nodeId: string; widgets: unknown[] }[] = [];
      for (const [nodeId, widgets] of Object.entries(powerDraft)) {
        updates.push({ nodeId, widgets });
      }
      for (const item of Object.values(stdDraft)) {
        updates.push({ nodeId: item.nodeId, widgets: item.widgets });
      }
      if (!updates.length) {
        setMsg('没有可保存的 LoRA');
        return;
      }
      await api(`/api/workflows/${encodeURIComponent(workflow.id)}/nodes`, {
        method: 'PATCH',
        body: JSON.stringify({ nodes: updates }),
      });
      setMsg('LoRA 强度已保存并生效');
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="loraPanel">
      {powerNodes.map(({ node, slots }) => {
        const widgets = powerDraft[String(node.id)] || node.widgets_values || [];
        return (
          <div className="loraGroup" key={String(node.id)}>
            <div className="loraGroupTitle">
              Power Lora · 节点 {String(node.id)}
              <small>{slots.length} 个</small>
            </div>
            {slots.map((slot) => {
              const live = (widgets[slot.index] as any) || {};
              const on = live.on !== false;
              const strength = Number(live.strength ?? slot.strength ?? 1);
              const name = String(live.lora || slot.lora || '');
              return (
                <div className={'loraRow' + (on ? '' : ' off')} key={`${node.id}-${slot.index}`}>
                  <label className="loraSwitch">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => updatePowerSlot(String(node.id), slot.index, { on: e.target.checked })}
                    />
                    <span>启用</span>
                  </label>
                  <div className="loraName" title={name}>{fileName(name)}</div>
                  <label className="loraStrength">
                    <span>强度 {strength.toFixed(2)}</span>
                    <input
                      type="range"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={strength}
                      disabled={!on}
                      onChange={(e) => updatePowerSlot(String(node.id), slot.index, { strength: Number(e.target.value) })}
                    />
                  </label>
                  <input
                    className="loraStrengthNum"
                    type="number"
                    min={-2}
                    max={2}
                    step={0.05}
                    value={strength}
                    disabled={!on}
                    onChange={(e) => updatePowerSlot(String(node.id), slot.index, { strength: Number(e.target.value) })}
                  />
                </div>
              );
            })}
          </div>
        );
      })}

      {Object.values(stdDraft).map((item) => (
        <div className="loraGroup" key={item.nodeId}>
          <div className="loraGroupTitle">
            {item.type} · 节点 {item.nodeId}
          </div>
          <div className="loraRow">
            <div className="loraName" title={item.name}>{fileName(item.name)}</div>
            <label className="loraStrength">
              <span>模型强度 {Number(item.strengthModel).toFixed(2)}</span>
              <input
                type="range"
                min={-2}
                max={2}
                step={0.05}
                value={item.strengthModel}
                onChange={(e) => updateStd(item.nodeId, { strengthModel: Number(e.target.value) })}
              />
            </label>
            {item.hasClip && (
              <label className="loraStrength">
                <span>CLIP强度 {Number(item.strengthClip).toFixed(2)}</span>
                <input
                  type="range"
                  min={-2}
                  max={2}
                  step={0.05}
                  value={item.strengthClip}
                  onChange={(e) => updateStd(item.nodeId, { strengthClip: Number(e.target.value) })}
                />
              </label>
            )}
          </div>
        </div>
      ))}

      <div className="btnRow" style={{ marginTop: 12 }}>
        <button className="primary" onClick={() => void saveAll()} disabled={saving || !dirty}>
          {saving ? '保存中...' : '✓ 保存 LoRA 强度'}
        </button>
        {msg && <span className="muted">{msg}</span>}
      </div>
    </div>
  );
}
