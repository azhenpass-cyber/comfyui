import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let comfyProcess: ChildProcess | null = null;

export function isComfyRunning(): boolean {
  return comfyProcess !== null && !comfyProcess.killed;
}

export function startComfy(installPath: string, port = 8188): { ok: boolean; error?: string } {
  if (isComfyRunning()) {
    return { ok: true, error: 'ComfyUI already running' };
  }

  if (!installPath || !fs.existsSync(installPath)) {
    return { ok: false, error: 'ComfyUI 路径不存在: ' + installPath };
  }

  // 检测启动方式
  const mainPy = path.join(installPath, 'main.py');
  if (!fs.existsSync(mainPy)) {
    return { ok: false, error: '路径下找不到 main.py，请确认是 ComfyUI 根目录' };
  }

  // 优先用 python_embeded，否则用系统 python
  const embeddedPy = path.join(installPath, 'python_embeded', 'python.exe');
  const pythonExe = fs.existsSync(embeddedPy) ? embeddedPy : 'python';

  try {
    comfyProcess = spawn(pythonExe, ['main.py', '--listen', '0.0.0.0', '--port', String(port)], {
      cwd: installPath,
      stdio: 'ignore',
      detached: false,
      windowsHide: false
    });

    comfyProcess.on('exit', () => {
      comfyProcess = null;
    });

    comfyProcess.on('error', (err) => {
      console.error('[ComfyLauncher] 启动失败:', err.message);
      comfyProcess = null;
    });

    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function stopComfy(): { ok: boolean; error?: string } {
  if (!isComfyRunning()) {
    return { ok: true, error: 'ComfyUI 未在运行' };
  }
  try {
    comfyProcess?.kill();
    comfyProcess = null;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
