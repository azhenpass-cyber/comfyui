import { useEffect, useState } from 'react';
import {
  api,
  type HealthState,
  type BridgeConfig,
  type WorkflowProfile,
  type CacheStats,
} from './lib';
import { Header } from './components/Header';
import { GeneratePanel } from './components/GeneratePanel';
import { WorkflowPanel } from './components/WorkflowPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { HelpPanel } from './components/HelpPanel';

type Tab = 'generate' | 'workflow' | 'settings' | 'help';

export function App() {
  const [tab, setTab] = useState<Tab>('generate');

  const [health, setHealth] = useState<HealthState | null>(null);
  const [config, setConfig] = useState<BridgeConfig>({
    publicDomain: '',
    publicBaseUrl: '',
    localApiPort: 7861,
    comfyUrl: 'http://127.0.0.1:8188/',
    tavoApiKey: '',
    requestTimeoutMs: 300000,
    resultMode: 'markdown',
    enableComfyCalls: false,
    logRequests: true,
    enableUpscale: true,
    comfyInstallPath: '',
    positivePromptTemplate: '',
    negativePrompt: '',
    galleryKeepCount: 500,
  });
  const [workflows, setWorkflows] = useState<WorkflowProfile[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats>({ count: 0, totalSize: '0 MB', entries: [] });
  const [comfyStatus, setComfyStatus] = useState(false);

  async function refresh() {
    try {
      const [h, w, c, ca, cs] = await Promise.allSettled([
        api<HealthState>('/api/health'),
        api<{ activeWorkflow: WorkflowProfile | null; workflows: WorkflowProfile[] }>('/api/workflows'),
        api<BridgeConfig>('/api/config'),
        api<CacheStats>('/api/cache'),
        api<{ running: boolean }>('/api/comfy/status'),
      ]);
      const nextHealth = h.status === 'fulfilled' ? h.value : null;
      const workflowState = w.status === 'fulfilled' ? w.value : null;
      const nextConfig = c.status === 'fulfilled' ? c.value : null;
      const nextComfyStatus = cs.status === 'fulfilled' ? cs.value.running : false;
      const nextCache = ca.status === 'fulfilled' ? ca.value : null;
      if (!workflowState) {
        setMessage('无法获取工作流列表，请检查后端');
        return;
      }

      if (nextHealth) setHealth(nextHealth);
      setWorkflows(workflowState.workflows);
      if (nextCache) setCacheStats(nextCache);
      if (nextConfig) setConfig((current) => ({ ...current, ...nextConfig, tavoApiKey: current.tavoApiKey }));
      if (nextComfyStatus !== undefined) setComfyStatus(nextComfyStatus);
    } catch (error) {
      setMessage(`后端连接失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  async function refreshLight() {
    try {
      const [nextHealth, nextConfig] = await Promise.all([
        api<HealthState>('/api/health'),
        api<BridgeConfig>('/api/config'),
      ]);
      setHealth(nextHealth);
      setConfig((current) => ({ ...current, ...nextConfig, tavoApiKey: current.tavoApiKey }));
    } catch (error) {
      setMessage(`后端连接失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (!message) return;
    const isErr = message.includes('失败') || message.includes('错误');
    const tm = setTimeout(() => setMessage(''), isErr ? 8000 : 180000);
    return () => clearTimeout(tm);
  }, [message]);

  const activeWorkflow = health?.activeWorkflow ?? null;

  return (
    <main className="shell">
      <Header
        health={health}
        cacheStats={cacheStats}
        comfyStatus={comfyStatus}
        activeWorkflow={activeWorkflow}
      />

      <nav className="tabs">
        <button className={`tab ${tab === 'generate' ? 'active' : ''}`} onClick={() => setTab('generate')}>
          <span className="tabIcon">◈</span>生图
        </button>
        <button className={`tab ${tab === 'workflow' ? 'active' : ''}`} onClick={() => setTab('workflow')}>
          <span className="tabIcon">▤</span>工作流
        </button>
        <button className={`tab ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
          <span className="tabIcon">⚙</span>设置
        </button>
        <button className={`tab ${tab === 'help' ? 'active' : ''}`} onClick={() => setTab('help')}>
          <span className="tabIcon">?</span>教程
        </button>
        </nav>

      <div className="content">
        {message && <div className="notice">{message}</div>}

        {tab === 'generate' && (
          <GeneratePanel
            health={health}
            workflows={workflows}
            config={config}
            setMessage={setMessage}
            onAfterGenerate={refresh}
          />
        )}

        {tab === 'workflow' && (
          <WorkflowPanel
            health={health}
            workflows={workflows}
            loading={loading}
            setMessage={setMessage}
            setLoading={setLoading}
            onRefresh={refresh}
            onRefreshLight={refreshLight}
          />
        )}

        {tab === 'help' && <HelpPanel />}

        {tab === 'settings' && (
          <SettingsPanel
            config={config}
            setConfig={setConfig}
            health={health}
            cacheStats={cacheStats}
            comfyStatus={comfyStatus}
            loading={loading}
            setMessage={setMessage}
            setLoading={setLoading}
            onRefreshLight={refreshLight}
            onRefresh={refresh}
          />
        )}
      </div>
    </main>
  );
}
