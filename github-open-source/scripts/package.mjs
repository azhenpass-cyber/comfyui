/**
 * 打包入口（替代 "npm run build && electron-builder"）。
 *
 * 核心目的：electron-builder 打包时会清空 release-v5/win-unpacked/ 目录，
 * 而运行中的 exe 把用户数据（配置、工作流、图片）存在 win-unpacked/data/ 里，
 * 直接打包会把用户数据全删掉。
 *
 * 方案：打包前把 win-unpacked/data 整体"移出"到 release-v5/_data-guard/，
 * electron-builder 清空目录时没有任何东西可删；打包完成后原样移回。
 * 任何一步失败（finally）都会恢复 data，绝不丢失用户数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'release-v5', 'win-unpacked', 'data');
const guardDir = path.join(root, 'release-v5', '_data-guard');

function run(cmd) {
  console.log(`[pack] $ ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: root, windowsHide: true });
}

let moved = false;
try {
  // 1. 把用户数据移出打包目录（瞬间完成，不复制、不占双倍空间）
  if (fs.existsSync(dataDir)) {
    if (fs.existsSync(guardDir)) {
      fs.rmSync(guardDir, { recursive: true, force: true }); // 清理残留的旧 guard（异常中断留下的）
    }
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    fs.renameSync(dataDir, guardDir);
    moved = true;
    console.log(`[pack] 用户数据已移出打包目录 → ${guardDir}`);
  } else {
    console.warn('[pack] 未找到 win-unpacked/data（可能已被清空），本次无数据可保护');
  }

  // 2. 关闭运行中的旧实例（exe 被占用会导致 electron-builder 写文件失败）
  //    taskkill 可能因权限/名称差异失败，再用 PowerShell 兜底按进程名强杀
  try {
    execSync('taskkill /F /IM "Tavo ComfyUI Bridge.exe" /T', { stdio: 'ignore', windowsHide: true });
  } catch { /* 未运行或失败，继续尝试兜底 */ }
  try {
    execSync('powershell -NoProfile -Command "Get-Process \'Tavo ComfyUI Bridge\',\'ComfyUI Bridge\' -ErrorAction SilentlyContinue | Stop-Process -Force"', { stdio: 'ignore', windowsHide: true });
    console.log('[pack] 已关闭运行中的旧实例');
  } catch { /* 没有在运行，忽略 */ }
  // 等文件句柄释放（杀毒软件扫描等可能短暂占用）
  await new Promise((r) => setTimeout(r, 3000));

  // 3. 正常构建 + 打包
  run('npm run build');
  run('npx electron-builder --win portable');
} finally {
  // 3. 无论成功失败，都把数据移回原位
  if (moved && fs.existsSync(guardDir)) {
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    fs.renameSync(guardDir, dataDir);
    console.log(`[pack] 用户数据已恢复 → ${dataDir}`);
  }
}
