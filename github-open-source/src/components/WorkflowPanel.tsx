import { useCallback, useRef, useState } from 'react';
import type { HealthState, WorkflowProfile, WorkflowMapping, WorkflowCheckResult } from '../lib';
import { api, apiBase, detectWorkflowNodes, pathToStr, sanitizeWorkflowId, strToPath } from '../lib';
import { ParamPanel } from '../ParamPanel';
import { LoraStrengthPanel } from './LoraStrengthPanel';

interface Props {
  health: HealthState | null;
  workflows: WorkflowProfile[];
  loading: boolean;
  setMessage: (m: string) => void;
  setLoading: (b: boolean) => void;
  onRefresh: () => Promise<void>;
  onRefreshLight: () => Promise<void>;
}

export function WorkflowPanel({ health, workflows, loading, setMessage, setLoading, onRefresh, onRefreshLight }: Props) {
  const activeWorkflowId = health?.activeWorkflow?.id;
  const activeWorkflow = workflows.find((w) => w.id === activeWorkflowId) ?? null;

  // 导入状态
  const [workflowJson, setWorkflowJson] = useState('');
  const [workflowName, setWorkflowName] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [detectedMapping, setDetectedMapping] = useState<WorkflowMapping | null>(null);
  const [detectDetails, setDetectDetails] = useState<string[]>([]);
  const [detectError, setDetectError] = useState('');
  const [detectedLoras, setDetectedLoras] = useState<Array<{ nodeId: string; type: string; name: string; strength?: number; on?: boolean }>>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 体检结果：导入前对草稿做的检查
  const [check, setCheck] = useState<WorkflowCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  // 体检结果：对已保存工作流点「检查」得到的
  const [savedCheck, setSavedCheck] = useState<{ id: string; result: WorkflowCheckResult } | null>(null);
  const [savedChecking, setSavedChecking] = useState('');

  // 编辑映射状态
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [editMapping, setEditMapping] = useState<WorkflowMapping | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);

  /** 调服务端体检。ComfyUI 在线时会顺带核对插件节点与模型文件是否齐全。 */
  const runCheck = useCallback(async (workflow: unknown, mapping: WorkflowMapping | null) => {
    setChecking(true);
    try {
      const resp = await api<{ ok?: boolean; result?: WorkflowCheckResult; error?: string }>(
        '/api/workflows/check',
        { method: 'POST', body: JSON.stringify({ workflow, mapping }) }
      );
      setCheck(resp?.result ?? null);
    } catch {
      // 体检失败不阻断导入：中转服务没起来时也应该能继续操作
      setCheck(null);
    } finally {
      setChecking(false);
    }
  }, []);

  const handleJsonChange = useCallback((jsonText: string) => {
    setWorkflowJson(jsonText);
    setDetectedMapping(null);
    setDetectDetails([]);
      setDetectedLoras([]);
    setDetectError('');
    setCheck(null);
    if (!jsonText.trim()) return;
    try {
      const parsed = JSON.parse(jsonText);
      const { suggested, details, loraFindings = [] } = detectWorkflowNodes(parsed);
      setDetectedMapping(suggested);
      setDetectDetails(details);
      setDetectedLoras(loraFindings || []);
      void runCheck(parsed, suggested);
    } catch (e) {
      setDetectError(e instanceof Error ? e.message : 'JSON 解析失败');
    }
  }, [runCheck]);

  const handleFileUpload = useCallback(
    (file: File) => {
      if (!file.name.endsWith('.json')) {
        setDetectError('只支持 .json 文件');
        return;
      }
      const nameFromFile = file.name.replace(/\.json$/i, '');
      if (!workflowName) setWorkflowName(nameFromFile);
      if (!workflowId) setWorkflowId(sanitizeWorkflowId(nameFromFile));
      const reader = new FileReader();
      reader.onload = () => {
        const text = reader.result as string;
        handleJsonChange(text);
        setMessage(`已加载文件：${file.name}`);
      };
      reader.onerror = () => setDetectError('文件读取失败');
      reader.readAsText(file);
    },
    [handleJsonChange, workflowName, workflowId, setMessage]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFileUpload(file);
    },
    [handleFileUpload]
  );

  async function importWorkflow(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const parsed = JSON.parse(workflowJson);
      const name = workflowName.trim() || `工作流-${Date.now()}`;
      const id = sanitizeWorkflowId(workflowId.trim() || name);
      const mapping = detectedMapping ?? {
        prompt: [],
        negativePrompt: [],
        width: [],
        height: [],
        seed: [],
        batchSize: [],
      };
      await api('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({ id, name, enabled: true, workflow: parsed, mapping, description: `${name}（自动检测导入）` }),
      });
      setWorkflowJson('');
      setWorkflowName('');
      setWorkflowId('');
      setDetectedMapping(null);
      setDetectDetails([]);
      setDetectedLoras([]);
      setDetectError('');
      setCheck(null);
      try {
        await api(`/api/workflows/${encodeURIComponent(id)}/activate`, { method: 'POST' });
        setMessage(`✓ 工作流「${name}」已导入并设为当前使用`);
      } catch {
        setMessage(`✓ 工作流「${name}」已导入（点击切换使用）`);
      }
      await onRefresh();
    } catch (error) {
      setMessage(`导入失败：${error instanceof Error ? error.message : 'JSON 格式错误'}`);
    } finally {
      setLoading(false);
    }
  }

  async function activateWorkflow(id: string) {
    setLoading(true);
    setMessage('');
    try {
      await api(`/api/workflows/${encodeURIComponent(id)}/activate`, { method: 'POST' });
      setMessage(`已切换工作流`);
      await onRefresh();
    } catch (error) {
      setMessage(`切换失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLoading(false);
    }
  }

  function startEditWorkflow(wf: WorkflowProfile) {
    setEditingWorkflowId(wf.id);
    setEditMapping({ ...wf.mapping });
    setEditName(wf.name);
    setEditDescription(wf.description ?? '');
  }

  function cancelEdit() {
    setEditingWorkflowId(null);
    setEditMapping(null);
    setEditName('');
    setEditDescription('');
  }

  async function saveWorkflowMapping() {
    if (!editingWorkflowId || !editMapping) return;
    setLoading(true);
    setMessage('');
    try {
      await api(`/api/workflows/${encodeURIComponent(editingWorkflowId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName, description: editDescription }),
      });
      await api(`/api/workflows/${encodeURIComponent(editingWorkflowId)}/mapping`, {
        method: 'PATCH',
        body: JSON.stringify({ mapping: editMapping }),
      });
      setMessage(`工作流「${editName}」已保存并即时生效`);
      cancelEdit();
      await onRefresh();
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLoading(false);
    }
  }

  /** 对已保存的工作流做体检（换了 ComfyUI 模型目录、装/卸插件后可以随时点） */
  async function checkSavedWorkflow(id: string, name: string) {
    setSavedChecking(id);
    setSavedCheck(null);
    setMessage('');
    try {
      const resp = await api<{ ok?: boolean; result?: WorkflowCheckResult; error?: string }>(
        '/api/workflows/check',
        { method: 'POST', body: JSON.stringify({ id }) }
      );
      if (resp?.result) {
        setSavedCheck({ id, result: resp.result });
        setMessage(`「${name}」${resp.result.summary}`);
      } else {
        setMessage(`检查失败：${resp?.error || '未知错误'}`);
      }
    } catch (error) {
      setMessage(`检查失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setSavedChecking('');
    }
  }

  async function deleteWorkflow(id: string, name: string) {
    if (!confirm(`确定删除工作流「${name}」吗？此操作不可撤销。`)) return;
    setLoading(true);
    setMessage('');
    try {
      await api(`/api/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setMessage(`工作流「${name}」已删除`);
      if (editingWorkflowId === id) cancelEdit();
      await onRefresh();
    } catch (error) {
      setMessage(`删除失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid">
      {/* 导入工作流 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">⬇</span>导入 ComfyUI 工作流</span>
          <small>拖拽 .json 文件或粘贴内容 → 自动检测节点 ID</small>
        </div>

        <div
          className={`dropZone${dragOver ? ' dragActive' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="dzIcon">⇪</span>
          <strong>{dragOver ? '松开鼠标导入' : '点击选择 或 拖拽 .json 文件到此处'}</strong>
          <small>支持 ComfyUI 导出的 workflow JSON 文件</small>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileUpload(f);
            }}
          />
        </div>

        <form className="importBox" onSubmit={importWorkflow}>
          <input placeholder="工作流 ID（可选，例如 anime）" value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} />
          <input placeholder="工作流名称（例如 二次元头像）" value={workflowName} onChange={(e) => setWorkflowName(e.target.value)} />
          <textarea
            placeholder="粘贴 ComfyUI workflow JSON（或直接拖拽 .json 文件到上方区域）"
            value={workflowJson}
            onChange={(e) => handleJsonChange(e.target.value)}
          />
          <button className="primary" type="submit" disabled={loading || !workflowJson || !workflowName}>
            {loading ? '导入中...' : detectedMapping ? '✓ 导入工作流（已自动检测）' : '▶ 导入工作流'}
          </button>
        </form>

        {/* 体检结果：告诉用户这个工作流能不能直接跑，不能的话缺什么 */}
        {(checking || check) && (
          <div className={'checkPanel' + (checking ? '' : check?.ok ? (check.problems.length ? ' warn' : ' pass') : ' fail')}>
            {checking ? (
              <strong>正在检查工作流是否能直接使用…</strong>
            ) : check ? (
              <>
                <strong>
                  {check.ok
                    ? check.problems.length
                      ? `可以使用，有 ${check.problems.length} 处提示`
                      : '这个工作流可以直接生图'
                    : '这个工作流现在跑不起来，需要先解决下面的问题'}
                </strong>
                <div className="checkMeta">
                  <span>{check.stats.nodeCount} 个节点</span>
                  <span>{check.stats.modelRefs} 个模型引用</span>
                  <span>
                    输出：{check.stats.outputNodes.length ? check.stats.outputNodes.join('、') : '无'}
                  </span>
                  {!check.comfyOnline && <span className="offlineTag">ComfyUI 未连接</span>}
                </div>
                {check.problems.length > 0 && (
                  <ul className="checkProblems">
                    {check.problems.map((p, i) => (
                      <li key={i} className={p.level}>
                        <span className="lvl">{p.level === 'error' ? '必须处理' : '提示'}</span>
                        <span className="msg">{p.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </div>
        )}

        {detectError && (
          <div className="detectPanel error">
            <strong>❌ {detectError}</strong>
          </div>
        )}
        {detectedMapping && detectDetails.length > 0 && (
          <div className="detectPanel success">
            <strong>✅ 自动检测到以下节点映射：</strong>
            <div className="detectInfo">
              {detectedMapping.prompt.length > 0 && (
                <span>正面提示词 → <code>{pathToStr(detectedMapping.prompt)}</code></span>
              )}
              {detectedMapping.negativePrompt.length > 0 && (
                <span>负面提示词 → <code>{pathToStr(detectedMapping.negativePrompt)}</code></span>
              )}
              {detectedMapping.width.length > 0 && detectedMapping.height.length > 0 && (
                <span>尺寸 → <code>{pathToStr(detectedMapping.width)}</code> / <code>{pathToStr(detectedMapping.height)}</code></span>
              )}
              {detectedMapping.seed.length > 0 && (
                <span>种子 → <code>{pathToStr(detectedMapping.seed)}</code></span>
              )}
              {detectedMapping.batchSize.length > 0 && (
                <span>批次 → <code>{pathToStr(detectedMapping.batchSize)}</code></span>
              )}
            </div>
                        {detectedLoras.length > 0 && (
              <div className="detectLoraList">
                <strong>LoRA 检查（{detectedLoras.length}）</strong>
                <ul>
                  {detectedLoras.map((l, i) => {
                    const file = String(l.name || '').split(/[/\\]/).pop() || l.name || '(空)';
                    return (
                      <li key={i} className={l.on === false ? 'off' : ''}>
                        <code>#{l.nodeId}</code>
                        <span className="loraType">{l.type}</span>
                        <span className="loraFile" title={l.name}>{file}</span>
                        {l.strength != null && <span className="loraStr">强度 {Number(l.strength).toFixed(2)}</span>}
                        {l.on === false && <span className="loraOff">关闭</span>}
                      </li>
                    );
                  })}
                </ul>
                <small className="muted">导入后可在下方「LoRA 强度」与「参数调节」中修改（含第三方节点）</small>
              </div>
            )}
            {detectedLoras.length === 0 && detectedMapping && (
              <div className="detectLoraList empty">
                <strong>LoRA 检查</strong>
                <p className="muted">未检测到 LoRA 节点。若使用非常规第三方 LoRA，导入后仍可在「参数调节」查看全部节点参数。</p>
              </div>
            )}
<details style={{ marginTop: '8px' }}>
              <summary>检测日志（{detectDetails.length} 条）</summary>
              <ul className="detectLog">
                {detectDetails.map((d, i) => (<li key={i}>{d}</li>))}
              </ul>
            </details>
          </div>
        )}
        {workflowJson.trim() && !detectedMapping && !detectError && (
          <div className="detectPanel">
            <strong>正在分析工作流结构...</strong>
          </div>
        )}
      </article>

      {/* 工作流管理 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">▤</span>工作流管理</span>
          <small>{workflows.length} 套 · 点击工作流可编辑映射配置</small>
        </div>
        <div className="workflowList">
          {workflows.length === 0 && <p className="muted">还没有导入工作流。在上方导入。</p>}
          {workflows.map((workflow) => (
            <div key={workflow.id} className="workflowRow">
              <button
                className={workflow.id === activeWorkflowId ? 'workflow active' : 'workflow'}
                onClick={() => activateWorkflow(workflow.id)}
                disabled={loading}
              >
                <span>{workflow.name}</span>
                <small>{workflow.id === activeWorkflowId ? '✓ 当前使用' : '点击切换'}</small>
              </button>
              <button
                className="btnSmall"
                onClick={() => void checkSavedWorkflow(workflow.id, workflow.name)}
                disabled={loading || savedChecking === workflow.id}
                title="核对插件节点、模型文件、输出节点和映射是否齐全"
              >
                {savedChecking === workflow.id ? '检查中...' : '检查'}
              </button>
              <button className="btnSmall" onClick={() => startEditWorkflow(workflow)} disabled={loading}>编辑</button>
              <button className="btnSmall danger" onClick={() => deleteWorkflow(workflow.id, workflow.name)} disabled={loading}>删除</button>
            </div>
          ))}
        </div>

        {savedCheck && (
          <div className={'checkPanel' + (savedCheck.result.ok ? (savedCheck.result.problems.length ? ' warn' : ' pass') : ' fail')}>
            <strong>
              {workflows.find((w) => w.id === savedCheck.id)?.name ?? savedCheck.id}：{savedCheck.result.summary}
            </strong>
            <div className="checkMeta">
              <span>{savedCheck.result.stats.nodeCount} 个节点</span>
              <span>{savedCheck.result.stats.modelRefs} 个模型引用</span>
              <span>
                输出：{savedCheck.result.stats.outputNodes.length ? savedCheck.result.stats.outputNodes.join('、') : '无'}
              </span>
              {!savedCheck.result.comfyOnline && <span className="offlineTag">ComfyUI 未连接</span>}
            </div>
            {savedCheck.result.problems.length > 0 && (
              <ul className="checkProblems">
                {savedCheck.result.problems.map((p, i) => (
                  <li key={i} className={p.level}>
                    <span className="lvl">{p.level === 'error' ? '必须处理' : '提示'}</span>
                    <span className="msg">{p.message}</span>
                  </li>
                ))}
              </ul>
            )}
            <button className="btnSmall" style={{ marginTop: 10 }} onClick={() => setSavedCheck(null)}>收起</button>
          </div>
        )}

        {editingWorkflowId && editMapping && (
          <div className="editPanel">
            <div className="panelHeader">
              <span className="title"><span className="icon">⚙</span>编辑工作流映射</span>
              <small>修改后点击保存即可即时生效</small>
            </div>
            <div className="formGrid">
              <label>
                工作流名称
                <input value={editName} onChange={(e) => setEditName(e.target.value)} />
              </label>
              <label>
                描述
                <input value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
              </label>
            </div>
            <div className="mappingGrid">
              <label>
                正面提示词节点路径
                <input value={pathToStr(editMapping.prompt)} onChange={(e) => setEditMapping({ ...editMapping, prompt: strToPath(e.target.value) })} placeholder="例如 12.widgets_values.0" />
              </label>
              <label>
                负面提示词节点路径
                <input value={pathToStr(editMapping.negativePrompt)} onChange={(e) => setEditMapping({ ...editMapping, negativePrompt: strToPath(e.target.value) })} placeholder="例如 4.widgets_values.0" />
              </label>
              <label>
                宽度节点路径
                <input value={pathToStr(editMapping.width)} onChange={(e) => setEditMapping({ ...editMapping, width: strToPath(e.target.value) })} placeholder="例如 3.widgets_values.0" />
              </label>
              <label>
                高度节点路径
                <input value={pathToStr(editMapping.height)} onChange={(e) => setEditMapping({ ...editMapping, height: strToPath(e.target.value) })} placeholder="例如 3.widgets_values.1" />
              </label>
              <label>
                种子节点路径
                <input value={pathToStr(editMapping.seed)} onChange={(e) => setEditMapping({ ...editMapping, seed: strToPath(e.target.value) })} placeholder="例如 11.widgets_values.0" />
              </label>
              <label>
                批量大小节点路径
                <input value={pathToStr(editMapping.batchSize)} onChange={(e) => setEditMapping({ ...editMapping, batchSize: strToPath(e.target.value) })} placeholder="例如 3.widgets_values.2" />
              </label>
            </div>
            <div className="btnRow" style={{ marginTop: 14 }}>
              <button className="primary" onClick={saveWorkflowMapping} disabled={loading}>
                {loading ? '保存中...' : '✓ 保存并即时生效'}
              </button>
              <button className="secondary" onClick={cancelEdit} disabled={loading}>取消</button>
            </div>
          </div>
        )}
      </article>

      {/* LoRA 强度 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">◈</span>LoRA 强度</span>
          <small>{activeWorkflow ? `${activeWorkflow.name} · 开关/强度即时保存` : '未选工作流'}</small>
        </div>
        <LoraStrengthPanel
          workflow={activeWorkflow}
          onSaved={() => { void onRefresh(); setMessage('LoRA 强度已保存并生效'); }}
        />
      </article>

      {/* 参数调节 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">⊤</span>参数调节</span>
          <small>{activeWorkflow ? `${activeWorkflow.name} · 改完保存即生效` : '未选工作流'}</small>
        </div>
        <ParamPanel
          workflow={activeWorkflow}
          apiBase={apiBase}
          onSaved={() => { void onRefresh(); setMessage('参数已保存并生效'); }}
        />
      </article>
    </div>
  );
}
