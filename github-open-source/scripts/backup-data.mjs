/**
 * 打包前自动备份用户数据（配置/工作流/日志，不含 images 图片）。
 *
 * 原因：electron-builder 打包时会清空 release-v5/win-unpacked/，
 * 而运行中的 exe 把用户数据存在 win-unpacked/data/ 里，不备份就会丢。
 * 图片量大且可再生，默认不备份；配置和日志必须留底。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'release-v5', 'win-unpacked', 'data');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(root, 'release-v5', `data-backup-${stamp}`);

if (!fs.existsSync(src)) {
  console.log('[backup-data] 未找到 win-unpacked/data（首次打包？），跳过备份');
  process.exit(0);
}

/** 要备份的文件（images 图片量大且可再生，不备份） */
const BACKUP_FILES = ['config.json', 'workflows.json', 'tasks.json', 'gen_log.json', 'logs.txt', 'poll-debug.log', 'crash.log'];
const BACKUP_DIRS = ['workflow-backups'];

fs.mkdirSync(dest, { recursive: true });
let count = 0;
for (const name of BACKUP_FILES) {
  const p = path.join(src, name);
  if (fs.existsSync(p)) {
    fs.copyFileSync(p, path.join(dest, name));
    count++;
  }
}
for (const name of BACKUP_DIRS) {
  const dir = path.join(src, name);
  if (fs.existsSync(dir)) {
    fs.cpSync(dir, path.join(dest, name), { recursive: true });
    count++;
  }
}
console.log(`[backup-data] 已备份 ${count} 项配置/数据到 ${dest}`);
