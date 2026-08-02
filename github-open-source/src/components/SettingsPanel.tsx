import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { HealthState, BridgeConfig, CacheStats } from '../lib';
import { api, apiBase } from '../lib';

interface Props {
  config: BridgeConfig;
  setConfig: (c: BridgeConfig) => void;
  health: HealthState | null;
  cacheStats: CacheStats;
  comfyStatus: boolean;
  loading: boolean;
  setMessage: (m: string) => void;
  setLoading: (b: boolean) => void;
  onRefreshLight: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function SettingsPanel({
  config, setConfig, health, cacheStats, comfyStatus, loading, setMessage, setLoading, onRefreshLight, onRefresh,
}: Props) {
  const [savedFlash, setSavedFlash] = useState(false);
  const [dataDir, setDataDir] = useState('');
  // 局域网地址（手机扫码访问用），30 秒轮询自动跟随 IP 变化
  const [netAddrs, setNetAddrs] = useState<Array<{ ip: string; iface: string; url: string }>>([]);
  const [netIdx, setNetIdx] = useState(0);
  const [netError, setNetError] = useState('');
  // Tavo 对接生成器：访问地址（默认自动填局域网 IP，可改成自己的域名/穿透地址）
  const [tavoAddr, setTavoAddr] = useState('');
  const tavoImageEndpoint = `${config.publicBaseUrl}/api/tavo/generate-image`;

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await api<{ ok: boolean; addresses: Array<{ ip: string; iface: string; url: string }> }>('/api/network');
        if (!alive) return;
        const list = r.addresses ?? [];
        setNetAddrs(list);
        setNetIdx((i) => (i >= list.length ? 0 : i));
        setNetError('');
      } catch {
        if (alive) setNetError('获取局域网地址失败');
      }
    };
    void load();
    const tm = setInterval(load, 30000); // IP 变了 30 秒内自动更新二维码
    return () => { alive = false; clearInterval(tm); };
  }, []);

  // 探测到局域网地址后，默认填入 Tavo 对接生成器（用户可改成自己的域名）
  useEffect(() => {
    if (!tavoAddr && netAddrs.length > 0) setTavoAddr(netAddrs[0].url);
  }, [netAddrs, tavoAddr]);

  // 数据目录路径（仅桌面端可取，浏览器访问时为空）
  useEffect(() => {
    const getDir = (window as any).bridgeAPI?.getDataDir;
    if (typeof getDir !== 'function') return;
    let cancelled = false;
    void (async () => {
      try {
        const dir = await getDir();
        if (!cancelled && typeof dir === 'string') setDataDir(dir);
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);

  async function openDataDir() {
    const open = (window as any).bridgeAPI?.openDataDir;
    if (typeof open !== 'function') {
      setMessage('仅桌面端支持打开数据目录');
      return;
    }
    try {
      const result = await open();
      if (result?.ok) setMessage(`已打开数据目录：${result.path}`);
      else setMessage(`打开失败：${result?.error || '未知错误'}`);
    } catch (error) {
      setMessage(`打开失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }


  async function saveConfig(event?: FormEvent) {
    event?.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      await api('/api/config', { method: 'POST', body: JSON.stringify(config) });
      setMessage('配置已保存');
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1800);
      await onRefreshLight();
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLoading(false);
    }
  }

  async function toggleSwitch(key: keyof BridgeConfig, value: boolean, onMsg?: string, offMsg?: string) {
    const nextConfig = { ...config, [key]: value };
    setConfig(nextConfig);
    try {
      await api('/api/config', { method: 'POST', body: JSON.stringify(nextConfig) });
      await onRefreshLight();
      setMessage(onMsg && value ? onMsg : offMsg && !value ? offMsg : '配置已更新');
    } catch { /* ignore */ }
  }

  async function clearCache() {
    if (!confirm('确定清空所有图片缓存吗？下次打开需要重新生图。')) return;
    setLoading(true);
    try {
      await api('/api/cache', { method: 'DELETE' });
      setMessage('缓存已清空');
      await onRefresh();
    } catch (error) {
      setMessage(`清空失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid">
      {/* 接口配置 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">◈</span>接口配置</span>
          <small>图片接口：{tavoImageEndpoint}</small>
        </div>
        <form className="formGrid" onSubmit={saveConfig}>
          <label>
            公网域名
            <input value={config.publicDomain} onChange={(e) => setConfig({ ...config, publicDomain: e.target.value })} />
          </label>
          <label>
            公网基础地址
            <input value={config.publicBaseUrl} onChange={(e) => setConfig({ ...config, publicBaseUrl: e.target.value })} />
          </label>
          <label>
            ComfyUI 地址
            <input value={config.comfyUrl} onChange={(e) => setConfig({ ...config, comfyUrl: e.target.value })} />
          </label>
          <label>
            Tavo API Key
            <input value={config.tavoApiKey} onChange={(e) => setConfig({ ...config, tavoApiKey: e.target.value })} placeholder="留空则不校验" />
          </label>
          <label>
            生图超时（毫秒）
            <input type="number" value={config.requestTimeoutMs} onChange={(e) => setConfig({ ...config, requestTimeoutMs: Number(e.target.value) })} />
          </label>
          <label>
            返回格式
            <select value={config.resultMode} onChange={(e) => setConfig({ ...config, resultMode: e.target.value as BridgeConfig['resultMode'] })}>
              <option value="markdown">Markdown 图片</option>
              <option value="url">URL 数组</option>
              <option value="text">纯文本链接</option>
            </select>
          </label>

          <label className="switchLine">
            <input type="checkbox" checked={config.enableComfyCalls} onChange={(e) => toggleSwitch('enableComfyCalls', e.target.checked, '⚡ 生图已开启', '🛡 安全模式已开启')} />
            <span className="label">真实调用 ComfyUI</span>
            <span className={`state ${config.enableComfyCalls ? 'on' : 'off'}`}>{config.enableComfyCalls ? '已开启' : '安全模式'}</span>
          </label>
          <label className="switchLine">
            <input type="checkbox" checked={config.enableUpscale} onChange={(e) => toggleSwitch('enableUpscale', e.target.checked, '放大已开启，生图会更慢', '放大已关闭，生图更快，图片为原始尺寸')} />
            <span className="label">启用放大</span>
            <span className={`state ${config.enableUpscale ? 'on' : 'off'}`}>{config.enableUpscale ? '已开启' : '已关闭'}</span>
          </label>

          <label>
            画廊保留张数
            <input type="number" min={0} step={100} value={config.galleryKeepCount}
              onChange={(e) => setConfig({ ...config, galleryKeepCount: Math.max(0, Number(e.target.value) || 0) })}
              title="图片画廊最多保留多少张，超出自动删除最旧的（0 = 不限制）" />
            <small style={{ fontSize: 11, opacity: 0.6 }}>超出自动删最旧 · 0 = 不限制</small>
          </label>

          {/* ComfyUI 启停 */}
          <div className="comfyControlBox" style={{ gridColumn: '1 / -1' }}>
            <div className="panelHeader" style={{ marginBottom: 6, paddingBottom: 8 }}>
              <span className="title"><span className="icon">⏻</span>ComfyUI 引擎控制</span>
              <small>{comfyStatus ? '运行中' : '未启动'}</small>
            </div>
            <div className="comfyPathRow">
              <input type="text" value={config.comfyInstallPath} placeholder="ComfyUI 安装路径"
                onChange={(e) => setConfig({ ...config, comfyInstallPath: e.target.value })} />
              <button type="button" className="secondary" onClick={async () => {
                const dir = (window as any).bridgeAPI?.openFolderDialog ? await (window as any).bridgeAPI.openFolderDialog() : null;
                if (dir) { const nc = { ...config, comfyInstallPath: dir }; setConfig(nc); await api('/api/config', { method: 'POST', body: JSON.stringify(nc) }); setMessage('已选择: ' + dir); }
              }}>浏览...</button>
            </div>
            <div className="comfyActionRow">
              <button type="button" className={comfyStatus ? 'secondary' : 'primary'}
                onClick={async () => {
                  try { await api('/api/comfy/start', { method: 'POST', body: JSON.stringify({ installPath: config.comfyInstallPath }) }); setMessage('ComfyUI 启动中...'); await onRefresh(); }
                  catch (e) { setMessage('启动失败: ' + (e instanceof Error ? e.message : String(e))); }
                }} disabled={!config.comfyInstallPath}>
                {comfyStatus ? 'ComfyUI 运行中' : '▶ 启动 ComfyUI'}
              </button>
              {comfyStatus && <button type="button" className="secondary danger" onClick={async () => {
                try { await api('/api/comfy/stop', { method: 'POST' }); setMessage('ComfyUI 已停止'); await onRefresh(); } catch { setMessage('停止失败'); }
              }}>■ 停止</button>}
              <small>{config.comfyInstallPath ? config.comfyInstallPath : '未指定路径'}</small>
            </div>
          </div>

          <button className={`primary${savedFlash ? ' flash' : ''}`} type="submit" disabled={loading} style={{ gridColumn: '1 / -1' }}>
            {loading ? '保存中...' : savedFlash ? '✓ 已保存' : '✓ 保存配置'}
          </button>
        </form>
      </article>

      {/* 手机扫码访问 */}
      <article className="panel">
        <div className="panelHeader">
          <span className="title"><span className="icon">📱</span>手机扫码访问</span>
          <small>同一 WiFi 扫码直达</small>
        </div>
        {netAddrs.length === 0 ? (
          <p className="muted">{netError || '未检测到局域网地址（可能未连接网络）'}</p>
        ) : (
          <>
            {netAddrs.length > 1 && (
              <select value={netIdx} onChange={(e) => setNetIdx(Number(e.target.value))} style={{ marginBottom: 10, width: '100%' }}>
                {netAddrs.map((a, i) => (
                  <option key={a.ip} value={i}>{a.url}（{a.iface}）</option>
                ))}
              </select>
            )}
            <div style={{ textAlign: 'center' }}>
              <img
                src={`${apiBase}/api/network/qrcode?text=${encodeURIComponent(netAddrs[netIdx]?.url || '')}`}
                alt="扫码访问"
                style={{ width: 190, height: 190, background: '#fff', padding: 8, borderRadius: 8, marginBottom: 8 }}
              />
              <p className="muted mono" style={{ wordBreak: 'break-all', fontSize: 13 }}>{netAddrs[netIdx]?.url}</p>
            </div>
            <div className="btnRow" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  try { void navigator.clipboard.writeText(netAddrs[netIdx]?.url || ''); setMessage('局域网地址已复制'); } catch { setMessage('复制失败'); }
                }}
              >复制地址</button>
            </div>
            <small className="muted" style={{ display: 'block', textAlign: 'center', marginTop: 6 }}>
              手机连同一 WiFi 扫码即开 · IP 变化后自动更新
            </small>

            <details className="lanTutorial" style={{ marginTop: 12, border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: '10px 12px' }}>
              <summary style={{ cursor: 'pointer', color: 'var(--accent)', fontSize: 13 }}>📖 使用教程（手机/群友端）</summary>
              <div style={{ fontSize: 12.5, lineHeight: 1.8, marginTop: 8, color: 'var(--text)' }}>
                <p><b>▍手机端</b></p>
                <p>1. 手机连上和电脑<b>同一个 WiFi / 路由器</b>（这点最重要）。</p>
                <p>2. 打开手机相机（或微信）对准二维码扫一扫。</p>
                <p>3. 手机浏览器自动打开生图界面 → 直接开始用。</p>
                <p><b>▍常见问题</b></p>
                <p>❓ 手机扫码后打不开 / 转圈超时 → 多半是没连同一个 WiFi，或电脑防火墙拦截。</p>
                <p>❓ Windows 首次会弹「防火墙」提示 → 点<b>「允许访问」</b>，否则手机连不上。</p>
                <p>❓ 电脑重启/换了 WiFi 后 IP 变了 → 二维码 <b>30 秒内自动更新</b>，重新扫一次即可。</p>
                <p>❓ 多个网卡地址显示 → 选手机能连的那个（通常 WLAN 或以太网）。</p>
                <p>❓ 手动打开也行 → 复制上方地址，用手机浏览器直接输入。</p>
              </div>
            </details>
          </>
        )}
      </article>

      {/* Tavo 对接正则生成器 */}
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">🔗</span>Tavo 对接生成器</span>
          <small>输入你的访问地址，一键生成对接用的接口和正则</small>
        </div>
        <label>
          你的访问地址
          <input
            value={tavoAddr}
            onChange={(e) => setTavoAddr(e.target.value)}
            placeholder="http://192.168.1.5:7861 或 https://你的域名"
            style={{ fontFamily: 'Consolas, monospace' }}
          />
          <small style={{ fontSize: 11, opacity: 0.6 }}>
            局域网填 http://IP:7861，公网填 https://你的域名（穿透地址）。不要以 / 结尾。
          </small>
        </label>
        {(() => {
          const base = tavoAddr.trim().replace(/\/+$/, '');
          if (!base) return null;
          const apiEndpoint = `${base}/api/tavo/generate-image`;
          const findRegex = 'image###([\\s\\S]*?)###';
          const replaceTmpl = `<iframe src="${base}/api/tavo/poll?prompt=$1" style="width:100%;border:0" allowfullscreen></iframe>`;
          const rows: Array<{ name: string; value: string; tip: string }> = [
            { name: 'Tavo 生图接口', value: apiEndpoint, tip: '填到 Tavo 的「生图接口地址」' },
            { name: '查找正则', value: findRegex, tip: '匹配 AI 消息里的 image###提示词### 标记' },
            { name: '替换为（正则替换模板）', value: replaceTmpl, tip: '把上面的标记替换成图片轮询 iframe' },
          ];
          return (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {rows.map((row) => (
                <div key={row.name} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 2 }}>{row.name}（{row.tip}）</div>
                    <div style={{
                      background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: 6,
                      padding: '8px 10px', fontSize: 12, fontFamily: 'Consolas, monospace', color: 'var(--neon-cyan)',
                      wordBreak: 'break-all', whiteSpace: 'pre-wrap',
                    }}>{row.value}</div>
                  </div>
                  <button
                    type="button"
                    className="btnSmall"
                    style={{ flexShrink: 0, marginTop: 18 }}
                    onClick={() => {
                      try { void navigator.clipboard.writeText(row.value); setMessage(`${row.name}已复制`); } catch { setMessage('复制失败，请手动复制'); }
                    }}
                  >复制</button>
                </div>
              ))}
            </div>
          );
        })()}
      </article>

      {/* 缓存管理 */}
      <article className="panel">
        <div className="panelHeader">
          <span className="title"><span className="icon">▦</span>图片缓存</span>
          <small>{cacheStats.count} 张 · {cacheStats.totalSize}</small>
        </div>
        {cacheStats.count > 0 ? (
          <>
            <div className="cacheList">
              {cacheStats.entries.slice(0, 8).map((entry, i) => (
                <div className="cacheEntry" key={i}>
                  <span className="cachePrompt">{entry.prompt}</span>
                  <small>{new Date(entry.createdAt).toLocaleString()}</small>
                </div>
              ))}
            </div>
            <button className="secondary danger full" onClick={clearCache} disabled={loading}>清空全部缓存</button>
          </>
        ) : (
          <p className="muted">暂无缓存图片</p>
        )}
      </article>

      {/* 服务状态 */}
      <article className="panel">
        <div className="panelHeader">
          <span className="title"><span className="icon">◉</span>服务状态</span>
        </div>
        <div className="paramChips">
          <span className="chip"><span className="k">服务</span><span className="v">{health?.ok ? '在线' : '离线'}</span></span>
          <span className="chip"><span className="k">域名</span><span className="v">{health?.domain || '-'}</span></span>
          <span className="chip"><span className="k">ComfyUI</span><span className="v">{health?.comfyOk ? '已连接' : '未连接'}</span></span>
          <span className="chip"><span className="k">引擎</span><span className="v">{comfyStatus ? '运行中' : '未启动'}</span></span>
          <span className="chip"><span className="k">模式</span><span className="v">{health?.enableComfyCalls ? '实生图' : '安全模式'}</span></span>
          <span className="chip"><span className="k">API</span><span className="v">{apiBase}</span></span>
        </div>
        {dataDir && (
          <div className="dataDirRow">
            <small className="muted" title={dataDir}>数据目录：{dataDir}</small>
            <button type="button" className="secondary" onClick={openDataDir}>打开数据目录</button>
          </div>
        )}
      </article>
    </div>
  );
}
