import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { BrowserWindow, app as electronApp, dialog, ipcMain, shell, type BrowserWindow as BrowserWindowType } from 'electron';

// 全局错误捕获：防止生图失败等服务端异常导致进程静默崩溃
process.on('uncaughtException', (err) => {
  const msg = `[${new Date().toISOString()}] uncaughtException: ${err.stack || err.message}\n`;
  try { fs.appendFileSync(path.join(process.cwd(), 'data', 'crash.log'), msg, 'utf8'); } catch {}
  console.error(msg);
});
process.on('unhandledRejection', (reason) => {
  const msg = `[${new Date().toISOString()}] unhandledRejection: ${String(reason)}\n`;
  try { fs.appendFileSync(path.join(process.cwd(), 'data', 'crash.log'), msg, 'utf8'); } catch {}
  console.error(msg);
});
// createBridgeApp 改为动态 import，确保 server 模块在数据目录切换后才加载


let mainWindow: BrowserWindowType | null = null;
let bridgeServer: any = null;
/** 实际生效的数据目录（whenReady 中确定），供「打开数据目录」按钮使用 */
let activeDataDir: string = path.join(process.cwd(), 'data');


/** 启动前清理占用端口的旧中转进程（同端口二次启动时避免 Failed to fetch） */
function killProcessOnPort(port: number): void {
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8', windowsHide: true });
    const pids = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes('LISTENING')) continue;
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && /^\d+$/.test(pid) && pid !== '0' && pid !== String(process.pid)) {
        pids.add(pid);
      }
    }
    for (const pid of pids) {
      try {
        execSync(`taskkill /F /PID ${pid}`, { windowsHide: true, stdio: 'ignore' });
        console.log(`[Tavo-ComfyUI Bridge] 已结束占用端口 ${port} 的旧进程 PID=${pid}`);
      } catch (e) {
        console.warn(`[Tavo-ComfyUI Bridge] 结束 PID=${pid} 失败`, e);
      }
    }
  } catch {
    // findstr 无匹配会非 0 退出，视为端口空闲
  }
}

function startBridgeServer(createBridgeAppFn: (typeof import('../server/app'))['createBridgeApp']) {
  let app, configStore;
  try {
    ({ app, configStore } = createBridgeAppFn());
    console.log('[Tavo-ComfyUI Bridge] createBridgeApp 成功');
  } catch (e) {
    console.error('[Tavo-ComfyUI Bridge] createBridgeApp 失败:', e);
    return null;
  }
  const config = configStore.load();

  console.log(`[Tavo-ComfyUI Bridge] 启动中转服务`);
  console.log(`[Tavo-ComfyUI Bridge] 配置路径: ${process.cwd()}/data/config.json`);
  console.log(`[Tavo-ComfyUI Bridge] 公网地址: ${config.publicBaseUrl}`);
  console.log(`[Tavo-ComfyUI Bridge] ComfyUI 地址: ${config.comfyUrl}`);
  console.log(`[Tavo-ComfyUI Bridge] 监听端口: ${config.localApiPort}`);

  killProcessOnPort(config.localApiPort);
  bridgeServer = app.listen(config.localApiPort, '0.0.0.0', () => {
    console.log(`Tavo-ComfyUI 中转服务运行在 http://127.0.0.1:${config.localApiPort}`);
  }).on('error', (error: NodeJS.ErrnoException) => {
    console.error(`[Tavo-ComfyUI Bridge] 端口 ${config.localApiPort} 监听失败: ${error.message}`);
    if (error.code === 'EADDRINUSE') {
      console.error(`[Tavo-ComfyUI Bridge] 端口被占用，尝试结束旧进程后重试...`);
      // retry listen after kill
      try {
        killProcessOnPort(config.localApiPort);
        setTimeout(() => {
          try {
            bridgeServer = app.listen(config.localApiPort, '0.0.0.0', () => {
              console.log(`Tavo-ComfyUI 中转服务运行在 http://127.0.0.1:${config.localApiPort}`);
            }).on('error', (err2: NodeJS.ErrnoException) => {
              console.error(`[Tavo-ComfyUI Bridge] 重试监听仍失败: ${err2.message}`);
            });
          } catch (e) {
            console.error('[Tavo-ComfyUI Bridge] 重试监听异常', e);
          }
        }, 400);
      } catch (e) {
        console.error('[Tavo-ComfyUI Bridge] 清理旧进程失败', e);
      }
    }
  });
  return configStore;
}

ipcMain.handle('open-folder-dialog', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory'],
    title: '选择 ComfyUI 安装目录'
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

/** 返回当前生效的数据目录路径（界面上显示用） */
ipcMain.handle('get-data-dir', () => activeDataDir);

/** 在系统文件管理器中打开数据目录，省去手动找隐藏的 %APPDATA% */
ipcMain.handle('open-data-dir', async () => {
  try {
    fs.mkdirSync(activeDataDir, { recursive: true });
    const error = await shell.openPath(activeDataDir);
    if (error) return { ok: false, path: activeDataDir, error };
    return { ok: true, path: activeDataDir };
  } catch (e) {
    return { ok: false, path: activeDataDir, error: e instanceof Error ? e.message : String(e) };
  }
});

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 720,
    title: 'Tavo ComfyUI Bridge',
    backgroundColor: '#f1f5f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

/**
 * 决定数据目录（config.json / workflows.json / images 都放这里）。
 *
 * 历史坑：早期用 `path.dirname(process.execPath)`，portable exe 运行时会先把自己
 * 解压到临时目录再执行，于是这个值拿到的是临时目录，数据会被系统清掉。
 * electron-builder 的 portable 启动器专门提供了 PORTABLE_EXECUTABLE_DIR，
 * 指向用户双击的那个 exe 的真实目录，用它才安全。
 *
 * 优先级（第一个能写的胜出）：
 *   1. TAVO_DATA_DIR 环境变量  —— 想让 exe 和源码共用一份数据时用
 *   2. exe 旁边的 data         —— 默认。用户看得见、好备份，不用碰隐藏的 %APPDATA%
 *   3. %APPDATA%\Tavo ComfyUI Bridge —— exe 放在 Program Files 等只读位置时的兜底
 * 开发模式（未打包）固定用项目根目录，保证源码里看到的就是实际数据。
 */
function resolveDataRoot(): string {
  if (!electronApp.isPackaged) return process.cwd();

  const canWrite = (root: string): boolean => {
    try {
      const dir = path.join(root, 'data');
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.writable');
      fs.writeFileSync(probe, '1');
      fs.unlinkSync(probe);
      return true;
    } catch {
      return false;
    }
  };

  const override = process.env.TAVO_DATA_DIR;
  if (override && override.trim()) {
    // 环境变量给的是 data 目录本身，取其父目录作为 root
    const trimmed = override.trim();
    const asRoot = path.basename(trimmed).toLowerCase() === 'data' ? path.dirname(trimmed) : trimmed;
    if (path.isAbsolute(asRoot) && canWrite(asRoot)) return asRoot;
    console.warn(`[Tavo-ComfyUI Bridge] TAVO_DATA_DIR 不可用，已忽略：${override}`);
  }

  // portable 启动器注入的真实 exe 目录；unpacked 版没有这个变量，退回 execPath 目录
  const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  if (exeDir && canWrite(exeDir)) return exeDir;

  return electronApp.getPath('userData');
}

electronApp.whenReady().then(async () => {
  const dataRoot = resolveDataRoot();
  const dataDir = path.join(dataRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'images'), { recursive: true });
  activeDataDir = dataDir;
  // 首次运行：把安装包内置的 data 资源带过来（已存在的文件不覆盖，避免冲掉用户自己的配置和工作流）
  const packagedDataDir = path.join(electronApp.getAppPath(), '..', 'data');
  for (const sourceDataDir of [packagedDataDir]) {
    if (!fs.existsSync(sourceDataDir) || path.resolve(sourceDataDir) === path.resolve(dataDir)) continue;
    for (const name of ['config.json', 'workflows.json', 'tasks.json', 'logs.txt']) {
      const src = path.join(sourceDataDir, name);
      const dst = path.join(dataDir, name);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    }
    const srcImgDir = path.join(sourceDataDir, 'images');
    if (fs.existsSync(srcImgDir)) {
      for (const f of fs.readdirSync(srcImgDir)) {
        const dst = path.join(dataDir, 'images', f);
        if (!fs.existsSync(dst)) fs.copyFileSync(path.join(srcImgDir, f), dst);
      }
    }
  }
  // 切换工作目录到 dataRoot，让 server 模块里所有 process.cwd() 拼接的 data/ 都指向这里
  process.chdir(dataRoot);
  console.log(`[Tavo-ComfyUI Bridge] 数据目录: ${dataDir}`);

  // 现在才加载 server 模块（其顶层 process.cwd() 会用切换后的目录）
  const { createBridgeApp } = await import('../server/app');
  const configStore = startBridgeServer(createBridgeApp);


  void createWindow();

  electronApp.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

electronApp.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (bridgeServer) bridgeServer.close();
    electronApp.quit();
  }
});
