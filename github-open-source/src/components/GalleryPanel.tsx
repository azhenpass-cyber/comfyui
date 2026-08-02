import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, apiBase, type GalleryItem, type GalleryResponse } from '../lib';

interface Props {
  setMessage: (m: string) => void;
  onAfterGenerate?: () => Promise<void>;
  /** 内嵌模式：不渲染外层 grid/panel 壳，直接展示内容（用于生图页历史面板） */
  embedded?: boolean;
}

function fmtSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes >= 1_073_741_824) return (bytes / 1_073_741_824).toFixed(2) + ' GB';
  if (bytes >= 1_048_576) return (bytes / 1_048_576).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function fmtTime(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return hm;
    return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' + hm;
  } catch {
    return '';
  }
}

export function GalleryPanel({ setMessage, onAfterGenerate, embedded }: Props) {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [workflowNames, setWorkflowNames] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterWorkflow, setFilterWorkflow] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // 防抖后的搜索词（输入停顿 300ms 才发起请求，避免逐键请求风暴）
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const tm = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(tm);
  }, [search]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterWorkflow) params.set('workflow', filterWorkflow);
      if (debouncedSearch) params.set('q', debouncedSearch);
      const res = await api<GalleryResponse>(`/api/gallery?${params.toString()}`);
      setItems(res.items ?? []);
      setWorkflowNames(res.workflowNames ?? []);
      setTotal(res.total ?? 0);
    } catch (error) {
      if (!silent) setMessage('加载画廊失败：' + (error instanceof Error ? error.message : '未知错误'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filterWorkflow, debouncedSearch, setMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  // SSE 实时刷新：生图请求/完成/删图时服务端推送日志事件，自动更新画廊
  useEffect(() => {
    let es: EventSource | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      es = new EventSource(`${apiBase}/api/gen-logs/stream`);
      es.addEventListener('logs', () => {
        if (refreshTimer) clearTimeout(refreshTimer);
        // 防抖 1.5s：pending/update/完成多次推送合并成一次刷新；静默刷新避免 loading 闪烁
        refreshTimer = setTimeout(() => { void load(true); }, 1500);
      });
      es.onerror = () => { /* 断线不处理，浏览器自动重连 */ };
    } catch { /* EventSource 不可用时退回手动刷新 */ }
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      try { es?.close(); } catch {}
    };
  }, [load]);

  // 选中项被删除/刷新后失效时关闭大图
  useEffect(() => {
    if (selected && !items.some((x) => x.filename === selected.filename)) {
      setSelected(null);
    }
  }, [items, selected]);

  // 键盘：Esc 关闭大图，←/→ 切换上一张/下一张
  useEffect(() => {
    if (!selected) return;
    const sel = selected;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setSelected(null);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const idx = items.findIndex((x) => x.filename === sel.filename);
        if (idx < 0) return;
        const next = e.key === 'ArrowLeft'
          ? items[(idx - 1 + items.length) % items.length]
          : items[(idx + 1) % items.length];
        setSelected(next);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, items]);

  const selectPrev = () => {
    if (!selected) return;
    const idx = items.findIndex((x) => x.filename === selected.filename);
    if (idx < 0) return;
    setSelected(items[(idx - 1 + items.length) % items.length]);
  };
  const selectNext = () => {
    if (!selected) return;
    const idx = items.findIndex((x) => x.filename === selected.filename);
    if (idx < 0) return;
    setSelected(items[(idx + 1) % items.length]);
  };

  async function removeImage(item: GalleryItem) {
    if (!confirm(`确定删除这张图片吗？\n${item.filename}\n（文件、缓存和生图日志记录会一并删除）`)) return;
    setDeleting(true);
    try {
      await api(`/api/gallery/${encodeURIComponent(item.filename)}`, { method: 'DELETE' });
      setMessage('图片已删除');
      if (selected?.filename === item.filename) setSelected(null);
      await load();
      if (onAfterGenerate) await onAfterGenerate();
    } catch (error) {
      setMessage('删除失败：' + (error instanceof Error ? error.message : '未知错误'));
    } finally {
      setDeleting(false);
    }
  }

  const imageUrl = (f: string) => `${apiBase}/images/${encodeURIComponent(f)}`;

  const sizeLabel = useMemo(() => {
    if (!items.length) return '';
    const totalBytes = items.reduce((s, x) => s + (x.size || 0), 0);
    return `${items.length} 张 · 共 ${fmtSize(totalBytes)}`;
  }, [items]);

  const body = (
    <>
      {!embedded && (
        <div className="panelHeader">
          <span className="title"><span className="icon">🖼</span>图片画廊</span>
          <small>{loading ? '加载中…' : sizeLabel || '暂无图片'}</small>
        </div>
      )}

      <div className="galleryToolbar">
          <select
            className="gallerySelect"
            value={filterWorkflow}
            onChange={(e) => setFilterWorkflow(e.target.value)}
            title="按工作流筛选"
          >
            <option value="">全部工作流</option>
            {workflowNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
          <input
            className="gallerySearch"
            type="search"
            placeholder="搜索提示词…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btnSmall" onClick={() => void load()} disabled={loading}>刷新</button>
          {filterWorkflow || search ? (
            <button
              className="btnSmall"
              onClick={() => { setFilterWorkflow(''); setSearch(''); }}
            >清除筛选</button>
          ) : null}
        </div>

        {loading ? (
          <div className="galleryEmpty">加载中…</div>
        ) : items.length === 0 ? (
          <div className="galleryEmpty">
            {total === 0 ? '还没有生成过图片，去「生图」页生成一张吧' : '没有符合条件的图片'}
          </div>
        ) : (
          <div className="galleryGrid">
            {items.map((item) => (
              <div key={item.filename} className="galleryCard" onClick={() => setSelected(item)}>
                <div className="galleryThumbWrap">
                  <img
                    className="galleryThumb"
                    src={imageUrl(item.filename)}
                    alt={item.prompt || item.filename}
                    loading="lazy"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(item);
                    }}
                  />
                  {item.width > 0 && item.height > 0 && (
                    <span className="gallerySizeBadge">{item.width}×{item.height}</span>
                  )}
                </div>
                <div className="galleryCardInfo">
                  <div className="galleryCardTitle" title={item.prompt || '(无提示词)'}>
                    {item.prompt ? item.prompt.split('\n')[0].slice(0, 60) : '(无提示词记录)'}
                  </div>
                  <div className="galleryCardMeta">
                    <span>{item.workflowName || '未知工作流'}</span>
                    <span>{fmtTime(item.time)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
    </>
  );

  return (
    <div className={embedded ? 'galleryEmbedBody' : 'grid'}>
      {embedded ? body : <article className="panel wide">{body}</article>}

      {selected && createPortal(
        <div className="lightbox galleryLightbox" onClick={() => setSelected(null)}>
          <button className="lightboxClose" onClick={() => setSelected(null)} title="关闭 (Esc)">✕</button>
          <button className="lightboxNav lightboxPrev" onClick={(e) => { e.stopPropagation(); selectPrev(); }} title="上一张 (←)">‹</button>
          <button className="lightboxNav lightboxNext" onClick={(e) => { e.stopPropagation(); selectNext(); }} title="下一张 (→)">›</button>
          <div className="lightboxBody galleryLightboxBody" onClick={(e) => e.stopPropagation()}>
            <img className="lightboxImg" src={imageUrl(selected.filename)} alt={selected.prompt || selected.filename} />
            <div className="lightboxPanel galleryLightboxPanel">
              <div className="lightboxPanelHeader">
                <span className="lightboxFileName" title={selected.filename}>{selected.filename}</span>
                <span className="lightboxFileMeta">
                  {fmtSize(selected.size)} · {selected.width > 0 ? `${selected.width}×${selected.height}` : ''} · {fmtTime(selected.time)}
                </span>
              </div>
              {selected.workflowName && (
                <div className="lightboxMetaRow"><span className="lightboxMetaKey">工作流</span><span>{selected.workflowName}</span></div>
              )}
              {selected.model && (
                <div className="lightboxMetaRow"><span className="lightboxMetaKey">模型</span><span>{selected.model}</span></div>
              )}
              {selected.loras.length > 0 && (
                <div className="lightboxMetaRow">
                  <span className="lightboxMetaKey">LoRA</span>
                  <span>{selected.loras.join('、')}</span>
                </div>
              )}
              {selected.seed > 0 && (
                <div className="lightboxMetaRow">
                  <span className="lightboxMetaKey">参数</span>
                  <span>
                    seed {selected.seed}
                    {selected.steps > 0 ? ` · ${selected.steps} 步` : ''}
                    {selected.cfg > 0 ? ` · cfg ${selected.cfg}` : ''}
                    {selected.sampler ? ` · ${selected.sampler}` : ''}
                    {selected.scheduler ? `/${selected.scheduler}` : ''}
                  </span>
                </div>
              )}
              {selected.prompt && (
                <details className="lightboxPromptBox">
                  <summary>正面提示词</summary>
                  <pre>{selected.prompt}</pre>
                </details>
              )}
              {selected.negativePrompt && (
                <details className="lightboxPromptBox">
                  <summary>负面提示词</summary>
                  <pre>{selected.negativePrompt}</pre>
                </details>
              )}
              <div className="lightboxActions">
                <a className="btnSmall" href={imageUrl(selected.filename)} download={selected.filename} target="_blank" rel="noreferrer">下载</a>
                <button
                  className="btnSmall"
                  onClick={() => {
                    try { void navigator.clipboard.writeText(imageUrl(selected.filename)); setMessage('图片地址已复制'); } catch { setMessage('复制失败，请手动复制'); }
                  }}
                >复制地址</button>
                <button
                  className="btnSmall"
                  onClick={() => {
                    const full = selected.negativePrompt ? `正面: ${selected.prompt}\n负面: ${selected.negativePrompt}` : selected.prompt;
                    try { void navigator.clipboard.writeText(full); setMessage('提示词已复制'); } catch { setMessage('复制失败'); }
                  }}
                >复制提示词</button>
                <button className="btnSmall galleryDeleteBtn" onClick={() => void removeImage(selected)} disabled={deleting}>删除</button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
