import type { HealthState, CacheStats, WorkflowProfile } from '../lib';

interface Props {
  health: HealthState | null;
  cacheStats: CacheStats;
  comfyStatus: boolean;
  activeWorkflow: WorkflowProfile | null;
}

export function Header({ health, cacheStats, comfyStatus, activeWorkflow }: Props) {
  return (
    <header className="topBar">
      <div className="brand">
        <div className="brandLogo">T</div>
        <div>
          <div className="brandTitle">TAVO BLUEPRINT</div>
          <div className="brandSub">ComfyUI · 工程控制台</div>
        </div>
      </div>

      <div className="statusCluster">
        <span className={`pill ${health?.ok ? 'online' : 'offline'}`}>
          <span className={`dot ${health?.ok ? 'green' : 'red'}`} />
          {health?.ok ? '服务在线' : '服务离线'}
        </span>

        <span className="pill">
          <span className={`dot ${health?.comfyOk ? 'green' : 'red'}`} />
          ComfyUI {health?.comfyOk ? '已连接' : '未连接'}
        </span>

        <span className="pill">
          <span className="dot cyan" />
          {comfyStatus ? '引擎运行中' : '引擎未启动'}
        </span>

        <span className="pill">缓存 {cacheStats.count} 张 · {cacheStats.totalSize}</span>

        <span className="pill">
          {health?.enableComfyCalls ? '⚡ 实生图' : '🛡 安全模式'}
        </span>
      </div>

      {activeWorkflow && (
        <span className="activeWfTag" title={activeWorkflow.name}>
          ◎ {activeWorkflow.name}
        </span>
      )}
    </header>
  );
}
