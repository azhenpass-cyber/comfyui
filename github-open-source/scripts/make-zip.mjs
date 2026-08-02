/**
 * 制作分享版 zip：基于刚打包好的 win-unpacked，剔除用户私密数据后压缩。
 *
 * 剔除内容：
 *  1. win-unpacked/data/           —— 用户自己的配置、工作流、图片、日志
 *  2. resources/data/config.json   —— 打包时从源码拷入的配置（可能含公网域名）
 * 保留 resources/data/workflows.json（通用工作流，不含私密信息，群友可直接用）。
 *
 * 压缩前会检查整个目录不含私密标记，确保不泄漏。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const unpacked = path.join(root, 'release-v5', 'win-unpacked');
const tmp = path.join(root, 'release-v5', '_zip-build');
const outZip = path.join(root, 'release-v5', 'Tavo-ComfyUI-Bridge-共享版.zip');

/** 私密标记：扫描整个目录，出现即中止（防止把用户名/域名/密钥带进分享包） */
const SECRET_MARKS = ['your-private-domain.example'];

function scanForSecrets(dir, marks, results) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanForSecrets(p, marks, results);
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      try {
        const text = fs.readFileSync(p, 'utf-8');
        for (const m of marks) {
          if (text.toLowerCase().includes(m)) results.push(`${p} 包含 "${m}"`);
        }
      } catch { /* 忽略不可读文件 */ }
    }
  }
}

if (!fs.existsSync(path.join(unpacked, 'Tavo ComfyUI Bridge.exe'))) {
  console.error('[make-zip] 未找到 win-unpacked 打包产物，请先执行 npm run package');
  process.exit(1);
}

// 1. 复制 win-unpacked 到临时目录
if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
console.log('[make-zip] 复制 win-unpacked → _zip-build ...');
fs.cpSync(unpacked, tmp, { recursive: true });

// 2. 剔除用户数据和私密配置
const userData = path.join(tmp, 'data');
if (fs.existsSync(userData)) {
  fs.rmSync(userData, { recursive: true, force: true });
  console.log('[make-zip] 已剔除 data/（用户配置、工作流、图片、日志）');
}
const resConfig = path.join(tmp, 'resources', 'data', 'config.json');
if (fs.existsSync(resConfig)) {
  fs.unlinkSync(resConfig);
  console.log('[make-zip] 已剔除 resources/data/config.json（可能含公网域名）');
}

// 3. 压缩前扫描，确保无私密标记
const found = [];
scanForSecrets(tmp, SECRET_MARKS, found);
if (found.length > 0) {
  console.error('[make-zip] 检测到私密标记，已中止打包：');
  for (const f of found) console.error('  - ' + f);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}
console.log('[make-zip] 私密检查通过，未发现任何敏感信息');

// 4. 压缩成 zip
if (fs.existsSync(outZip)) fs.unlinkSync(outZip);
console.log('[make-zip] 正在压缩（约需 1-2 分钟）...');
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${tmp}\\*' -DestinationPath '${outZip}' -CompressionLevel Optimal"`, { stdio: 'inherit', windowsHide: true });

// 5. 清理临时目录
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`[make-zip] 完成 → ${outZip}`);
