import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { ConfigStore } from './configStore.js';
import { ComfyClient } from './comfyClient.js';
import { imageCache } from './imageCache.js';
import { ImageProxy } from './imageProxy.js';
import { runGenerate } from './generateHandler.js';
import { errorPlaceholderPng, transparentPlaceholderPng } from './errorPng.js';
import { toUserFacingError } from './comfyError.js';
import { TaskStore } from './taskStore.js';
import { WorkflowManager } from './workflowManager.js';
import { readGenLogs, clearGenLogs, parseImageMetadata, subscribeGenLogs, removeGenLogsByFilename } from './generationLogger.js';
import { startComfy, stopComfy, isComfyRunning } from './comfyLauncher.js';
import { GenerationQueue } from './generationQueue.js';
import { checkWorkflow } from './workflowCheck.js';

const configStore = new ConfigStore();
const workflowManager = new WorkflowManager(path.join(process.cwd(), 'data', 'workflows.json'));
const taskStore = new TaskStore();
const comfyClient = new ComfyClient(() => configStore.load());
const imageProxy = new ImageProxy();
const generationQueue = new GenerationQueue(taskStore, async () => {
  try { await comfyClient.interrupt(); } catch { /* ComfyUI may already be offline */ }
});
const backupDir = path.join(process.cwd(), 'data', 'workflow-backups');

// --------------- ComfyUI 健康状态缓存（30秒 TTL） ---------------
let cachedComfyOk = false;
let cachedComfyOkAt = 0;

async function checkComfyOk(comfyUrl: string): Promise<boolean> {
  if (Date.now() - cachedComfyOkAt < 30_000) return cachedComfyOk;
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 2500);
    const resp = await fetch(
      `${String(comfyUrl).replace(/\/$/, '')}/system_stats`,
      { signal: ctrl.signal }
    );
    cachedComfyOk = resp.ok;
  } catch {
    cachedComfyOk = false;
  }
  cachedComfyOkAt = Date.now();
  return cachedComfyOk;
}


function sanitizeWorkflowId(input: string): string {
  const cleaned = String(input || '')
    .trim()
    .toLowerCase()
    // 保留中文、日文、韩文、字母数字、连字符、下划线
    .replace(/[^\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7afa-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (cleaned && cleaned !== '-') return cleaned.slice(0, 80);
  return `wf-${Date.now().toString(36)}`;
}

export function createBridgeApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // --------------- CORS ---------------
  // Electron file:// 请求 Origin 为 null；本机/局域网访问也需要放行，否则前端 fetch 会直接 Failed to fetch
  const cfg = configStore.load();
  const allowedOrigins = new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:7861',
    'http://127.0.0.1:7861',
    'null'
  ]);
  if (cfg.publicDomain) {
    const domain = String(cfg.publicDomain).replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (domain) {
      allowedOrigins.add(`https://${domain}`);
      allowedOrigins.add(`http://${domain}`);
    }
  }
  if (cfg.publicBaseUrl) {
    try {
      const u = new URL(cfg.publicBaseUrl);
      allowedOrigins.add(`${u.protocol}//${u.host}`);
    } catch { /* ignore invalid url */ }
  }
  app.use(cors({
    origin(origin, callback) {
      // 无 Origin（同源 / curl / 部分本地请求）直接放行
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      // 本机任意端口
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
      // 局域网 IP（方便手机同网调试）
      if (/^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      // 配置了公网域名时，子路径/端口变体也放行
      if (cfg.publicDomain && origin.includes(String(cfg.publicDomain).replace(/^https?:\/\//, '').split('/')[0])) {
        return callback(null, true);
      }
      // 桌面中转优先可用性：避免 CORS 误伤导入/生图
      return callback(null, true);
    },
    credentials: true
  }));
  // GLOBAL REQ LOG: 记录每个请求的完整路径和方法，诊断 Tavo 到底请求了什么
  app.use((req, _res, next) => {
    try { fs.appendFileSync(path.join(process.cwd(), 'data', 'poll-debug.log'), `[${new Date().toISOString()}] REQ ${req.method} ${req.url} ua=${String(req.headers['user-agent']||'').slice(0,50)} referer=${String(req.headers['referer']||'').slice(0,50)}\n`, 'utf8'); } catch {}
    next();
  });

  // --------------- 静态文件 ---------------
  // 前端 dist — 30天缓存
  // 前端 dist：打包后 dist 在 asar 内（__dirname/../dist），开发时在 cwd/dist
  // __dirname 在 ESM 下不存在，用兼容写法
  const thisDir = typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));
  const distDir = fs.existsSync(path.join(thisDir, '..', 'dist', 'index.html'))
    ? path.join(thisDir, '..', 'dist')
    : path.join(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { maxAge: '30d', etag: true }));
  }

  // 图片 — 一年缓存，手机浏览器再打开不用重新下载
  const imagesDir = path.join(process.cwd(), 'data', 'images');
  if (fs.existsSync(imagesDir)) {
    app.use(
      '/images',
      express.static(imagesDir, {
        maxAge: '365d',
        immutable: true,
        etag: true,
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      })
    );
  }

  // --------------- PWA ---------------
  app.get('/manifest.json', (_req, res) => {
    res.json({
      name: 'Tavo ComfyUI Bridge',
      short_name: 'Tavo',
      description: 'AI 图片生成，随时随地',
      start_url: '/',
      display: 'standalone',
      background_color: '#050510',
      theme_color: '#050510',
      lang: 'zh-CN',
      orientation: 'portrait',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
      ]
    });
  });

  app.get('/sw.js', (_req, res) => {
    res.type('application/javascript');
    res.send(`const CACHE_NAME='tavo-v3';const URLS=['/','/manifest.json'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(URLS)));});
self.addEventListener('fetch',e=>{if(e.request.url.includes('/images/'))return;e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)))));});`);
  });

  // =============== API ===============

  // 健康检查（ComfyUI 连通性缓存 30 秒）
  app.get('/api/health', async (_req, res) => {
    const config = configStore.load();
    const activeWorkflow = workflowManager.getActiveWorkflow();
    const comfyOk = await checkComfyOk(config.comfyUrl);
    res.json({
      ok: true,
      domain: config.publicDomain,
      publicBaseUrl: config.publicBaseUrl,
      comfyUrl: config.comfyUrl,
      comfyOk,
      enableComfyCalls: config.enableComfyCalls,
      activeWorkflow
    });
  });

  // ping (lightweight liveness probe for reverse-proxy checks)
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true, message: 'Tavo-ComfyUI bridge online', time: new Date().toISOString() });
  });

  app.get('/api/config', (_req, res) => {
    res.json(configStore.load());
  });

  app.post('/api/config/export', (_req, res) => {
    res.json({ exportedAt: new Date().toISOString(), config: configStore.load() });
  });

  app.post('/api/config/import', (req, res) => {
    try {
      const imported = req.body?.config ?? req.body;
      if (!imported || typeof imported !== 'object') throw new Error('配置格式无效');
      res.json({ ok: true, config: configStore.save(imported) });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/config', (req, res) => {
    try {
      const partial: Record<string, unknown> = req.body ?? {};
      const current = configStore.load();
      const allowedKeys = [
        'publicDomain', 'publicBaseUrl', 'localApiPort',
        'comfyUrl', 'tavoApiKey', 'requestTimeoutMs',
        'resultMode',         'enableComfyCalls', 'logRequests',
        'enableUpscale',
        'comfyInstallPath',
        'galleryKeepCount',
      ];
      for (const key of allowedKeys) {
        if (key in partial) {
          (current as unknown as Record<string, unknown>)[key] = partial[key];
        }
      }
      configStore.save(current);
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // --------- 工作流 ---------
  app.get('/api/workflows', (_req, res) => {
    try {
      const workflows = workflowManager.listWorkflows();
      const active = workflowManager.getActiveWorkflow();
      res.json({ workflows, activeWorkflow: active ?? null });
    } catch (error) {
      try { fs.appendFileSync(path.join(process.cwd(), 'data', 'crash.log'), `[${new Date().toISOString()}] generate error: ${String(error)}\n`, 'utf8'); } catch {}
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  app.get('/api/workflows/:id/backups', (req, res) => {
    try {
      res.json({ backups: workflowManager.listBackups(req.params.id, backupDir) });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/workflows/:id/backups', (req, res) => {
    try {
      const filename = workflowManager.createBackup(req.params.id, backupDir);
      res.json({ ok: true, filename });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/workflows/:id/backups/restore', (req, res) => {
    try {
      const profile = workflowManager.restoreBackup(req.params.id, String(req.body?.filename ?? ''), backupDir);
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/workflows/import', (req, res) => {
    try {
      const body = req.body ?? {};
      const workflow = body.workflow ?? body;
      if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
        return res.status(400).json({ ok: false, error: '工作流 JSON 无效：需要对象格式' });
      }
      const hasNodes = Array.isArray((workflow as any).nodes) && (workflow as any).nodes.length > 0;
      const hasApiNodes = Object.values(workflow as any).some((v: any) => v && typeof v === 'object' && (v.class_type || v.inputs));
      if (!hasNodes && !hasApiNodes) {
        return res.status(400).json({ ok: false, error: '工作流 JSON 中没有可用节点，请确认是 ComfyUI 导出的 workflow 文件' });
      }
      const name = String(body.name ?? `workflow-${Date.now()}`);
      const rawId = String(body.id ?? '').trim();
      const id = sanitizeWorkflowId(rawId || name);
      const profile = workflowManager.upsertWorkflow({
        id,
        name,
        enabled: true,
        workflow,
        description: body.description ?? '',
        preferredTemplate: body.preferredTemplate ?? workflowManager.listWorkflows().find((w) => w.id === id)?.preferredTemplate ?? '',
        mapping: body.mapping ?? {}
      });
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // 兼容前端 POST /api/workflows（与 /import 同义，避免前端路径不匹配导致导入失败）
  app.post('/api/workflows', (req, res) => {
    try {
      const body = req.body ?? {};
      const workflow = body.workflow ?? body;
      if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
        return res.status(400).json({ ok: false, error: '工作流 JSON 无效：需要对象格式' });
      }
      const hasNodes = Array.isArray((workflow as any).nodes) && (workflow as any).nodes.length > 0;
      const hasApiNodes = Object.values(workflow as any).some((v: any) => v && typeof v === 'object' && (v.class_type || v.inputs));
      if (!hasNodes && !hasApiNodes) {
        return res.status(400).json({ ok: false, error: '工作流 JSON 中没有可用节点，请确认是 ComfyUI 导出的 workflow 文件' });
      }
      const name = String(body.name ?? `workflow-${Date.now()}`);
      const rawId = String(body.id ?? '').trim();
      const id = sanitizeWorkflowId(rawId || name);
      const profile = workflowManager.upsertWorkflow({
        id,
        name,
        enabled: true,
        workflow,
        description: body.description ?? '',
        preferredTemplate: body.preferredTemplate ?? workflowManager.listWorkflows().find((w) => w.id === id)?.preferredTemplate ?? '',
        mapping: body.mapping ?? {}
      });
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // 修改工作流元信息（名称/描述/启用状态）
  app.patch('/api/workflows/:id', (req, res) => {
    try {
      const profile = workflowManager.updateMeta(req.params.id, {
        name: req.body?.name,
        description: req.body?.description,
        enabled: req.body?.enabled
      });
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/workflows/:id/activate', (req, res) => {
    try {
      const profile = workflowManager.setActiveWorkflow(req.params.id);
      // 切换工作流自动换提示词模板
      if (profile.preferredTemplate !== undefined) {
        const cfg = configStore.load();
        cfg.positivePromptTemplate = profile.preferredTemplate;
        configStore.save(cfg);
      }
      res.json({ ok: true, activeWorkflowId: profile.id, name: profile.name });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // 更新工作流映射配置（修复：前端一直在调但后端没注册）
 app.patch('/api/workflows/:id/mapping', (req, res) => {
   try {
     const profile = workflowManager.updateMapping(req.params.id, req.body?.mapping ?? {});
     res.json({ ok: true, profile });
   } catch (error) {
     res.status(400).json({ ok: false, error: String(error) });
   }
 });

  // 保存某工作流在生图页里最后使用的正/负面提示词（随工作流持久化）
  app.patch('/api/workflows/:id/prompts', (req, res) => {
    try {
      const positive = typeof req.body?.positive === 'string' ? req.body.positive : undefined;
      const negative = typeof req.body?.negative === 'string' ? req.body.negative : undefined;
      const profile = workflowManager.updatePrompts(req.params.id, positive, negative);
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // 直接修改工作流节点的参数值（参数调节页用），可批量改多个节点
  app.patch('/api/workflows/:id/nodes', (req, res) => {
    try {
      const body = req.body ?? {};
      const updates = Array.isArray(body.nodes)
        ? body.nodes
        : [{ nodeId: body.nodeId, widgets: body.widgets ?? body.widgetsValues }];
      // 过滤无效项
      const valid = updates.filter((u: any) => u && u.nodeId && Array.isArray(u.widgets));
      if (valid.length === 0) {
        return res.status(400).json({ ok: false, error: '请提供有效的 nodeId 和 widgetsValues' });
      }
      // 批量更新，只落盘一次
      const profile = workflowManager.updateNodeWidgetsBatch(req.params.id, valid.map((u: any) => ({
        nodeId: String(u.nodeId),
        widgets: u.widgets,
      })));
      res.json({ ok: true, profile });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.delete('/api/workflows/:id', (req, res) => {
    try {
      workflowManager.deleteWorkflow(req.params.id);
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  // 工作流体检：导入前后都能调。传 workflow+mapping 检查草稿，只传 :id 检查已存的。
  app.post('/api/workflows/check', async (req, res) => {
    try {
      const body = req.body ?? {};
      let workflow = body.workflow;
      let mapping = body.mapping;
      if (!workflow && body.id) {
        const saved = workflowManager.listWorkflows().find((w) => w.id === String(body.id));
        if (!saved) return res.status(404).json({ ok: false, error: `工作流不存在：${body.id}` });
        workflow = saved.workflow;
        mapping = mapping ?? saved.mapping;
      }
      const result = await checkWorkflow(workflow, mapping, configStore.load());
      res.json({ ok: true, result });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // --------- 任务 ---------
  app.get('/api/tasks', (req, res) => {
    try {
      const limit = parseInt(String(req.query.limit ?? '20'), 10);
      res.json(taskStore.list(limit));
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  app.get('/api/tasks/:id', (req, res) => {
    const task = taskStore.get(req.params.id);
    if (!task) return res.status(404).json({ ok: false, error: '任务不存在' });
    res.json(task);
  });

  app.post('/api/tasks/:id/cancel', (req, res) => {
    const cancelled = generationQueue.cancel(req.params.id);
    if (!cancelled) return res.status(404).json({ ok: false, error: '任务不存在或已完成' });
    res.json({ ok: true, task: taskStore.get(req.params.id) });
  });

  // --------- 缓存 ---------
  app.get('/api/cache', (_req, res) => {
    try {
      res.json(imageCache.stats(20));
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  app.delete('/api/cache', (_req, res) => {
    try {
      imageCache.clear();
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  app.delete('/api/images/:filename', (req, res) => {
    try {
      const filename = path.basename(req.params.filename);
      if (filename !== req.params.filename) return res.status(400).json({ ok: false, error: '无效文件名' });
      res.json({ ok: true, removed: imageCache.remove(filename) });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

    
  // 图片元数据：解析 PNG 内嵌 prompt（模型/LoRA/提示词/KSampler），供前端在图片旁显示
  app.get('/api/images/:filename/metadata', (req, res) => {
    try {
      const filename = path.basename(String(req.params.filename || ''));
      if (!filename || filename !== req.params.filename) {
        return res.status(400).json({ ok: false, error: '无效文件名' });
      }
      const imagePath = path.join(process.cwd(), 'data', 'images', filename);
      if (!fs.existsSync(imagePath)) {
        return res.status(404).json({ ok: false, error: '图片不存在' });
      }
      const meta = parseImageMetadata(imagePath, '', filename);
      res.json({ ok: true, ...meta });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

// --------- 生图日志 ---------
  // 生图日志实时推送：有请求/完成就立刻通知前端
  app.get('/api/gen-logs/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    const send = (logs: unknown) => {
      try {
        res.write(`event: logs\ndata: ${JSON.stringify(logs)}\n\n`);
      } catch {}
    };
    // 先推当前列表（只推最新一批，前端按 id 合并，不会顶掉已加载的更早记录）
    send(readGenLogs(100));
    const unsub = subscribeGenLogs((logs) => send(logs));
    // 心跳，防止中间层断开
    const hb = setInterval(() => {
      try { res.write(': ping\n\n'); } catch {}
    }, 15000);
    req.on('close', () => {
      clearInterval(hb);
      unsub();
    });
  });

  app.get('/api/gen-logs', (req, res) => {
    try {
      // 不传 limit 或 limit<=0 时返回全部日志（前端「生图日志」需要完整历史）
      const raw = req.query.limit;
      const parsed = raw == null || String(raw).trim() === '' ? 0 : parseInt(String(raw), 10);
      const limit = Number.isFinite(parsed) ? parsed : 0;
      res.json(readGenLogs(limit));
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  app.delete('/api/gen-logs', (_req, res) => {
    try {
      clearGenLogs();
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

// --------- 图片画廊 ---------
  // 列出 data/images 下的全部图片，并关联 gen_log 元数据（工作流/提示词/参数）
  const GALLERY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

  /** 校验图片文件头：0 字节或文件头损坏的视为裂图，返回 false */
  function isValidImageFile(filePath: string): boolean {
    try {
      const fd = fs.openSync(filePath, 'r');
      const head = Buffer.alloc(12);
      const read = fs.readSync(fd, head, 0, 12, 0);
      fs.closeSync(fd);
      if (read < 4) return false; // 文件太小，肯定是坏的
      // PNG: 89 50 4E 47 0D 0A 1A 0A
      if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return true;
      // JPEG: FF D8 FF
      if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
      // GIF: 'GIF8'
      if (head.toString('ascii', 0, 4) === 'GIF8') return true;
      // WebP: RIFF....WEBP
      if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return true;
      return false;
    } catch {
      return false;
    }
  }

  /** 删除一张图片文件 + 清理缓存索引与生图日志，返回是否删掉了文件 */
  function deleteGalleryImage(filename: string, imagesDir: string): boolean {
    try {
      const filePath = path.join(imagesDir, filename);
      let fileRemoved = false;
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        fileRemoved = true;
      }
      imageCache.remove(filename);
      removeGenLogsByFilename(filename);
      return fileRemoved;
    } catch (e) {
      console.error('[Gallery] delete failed:', filename, e);
      return false;
    }
  }

  app.get('/api/gallery', (req, res) => {
    try {
      const imagesDir = path.join(process.cwd(), 'data', 'images');
      if (!fs.existsSync(imagesDir)) {
        return res.json({ ok: true, total: 0, items: [] });
      }

      // 1. 裂图自愈：文件头校验失败（0 字节/损坏）的图片直接删除，不再出现在画廊
      const removedBroken: string[] = [];
      for (const f of fs.readdirSync(imagesDir)) {
        if (!GALLERY_EXTS.has(path.extname(f).toLowerCase())) continue;
        const fp = path.join(imagesDir, f);
        if (!isValidImageFile(fp)) {
          if (deleteGalleryImage(f, imagesDir)) removedBroken.push(f);
        }
      }
      if (removedBroken.length > 0) {
        console.warn(`[Gallery] 已清理 ${removedBroken.length} 张损坏图片: ${removedBroken.join(', ')}`);
      }

      const files = fs.readdirSync(imagesDir).filter((f) => GALLERY_EXTS.has(path.extname(f).toLowerCase()));
      const logs = readGenLogs(0);
      const logByFile = new Map<string, (typeof logs)[number]>();
      for (const log of logs) {
        if (log && log.imageFilename && !logByFile.has(log.imageFilename)) {
          logByFile.set(log.imageFilename, log);
        }
      }
      const items = files.map((filename) => {
        let size = 0;
        let mtime = '';
        try {
          const st = fs.statSync(path.join(imagesDir, filename));
          size = st.size;
          mtime = st.mtime.toISOString();
        } catch { /* 文件可能刚被删 */ }
        const log = logByFile.get(filename);
        return {
          filename,
          size,
          mtime,
          workflowName: log?.workflowName || '',
          prompt: log?.positivePrompt || '',
          negativePrompt: log?.negativePrompt || '',
          width: log?.width || 0,
          height: log?.height || 0,
          seed: log?.seed || 0,
          steps: log?.steps || 0,
          cfg: log?.cfg || 0,
          sampler: log?.sampler || '',
          scheduler: log?.scheduler || '',
          model: log?.model || '',
          loras: log?.loras || [],
          time: log?.time || mtime,
          status: log?.status || 'done',
        };
      }).sort((a, b) => (b.time || '').localeCompare(a.time || ''));

      // 2. 存储上限：超过配置的 galleryKeepCount（0=不限）时，删除最旧的图片
      const keepCount = Number(configStore.load().galleryKeepCount);
      if (Number.isFinite(keepCount) && keepCount > 0 && items.length > keepCount) {
        const toRemove = items.slice(keepCount); // 已按时间倒序，尾部即最旧
        for (const item of toRemove) {
          deleteGalleryImage(item.filename, imagesDir);
        }
        console.warn(`[Gallery] 超过上限 ${keepCount} 张，已自动清理 ${toRemove.length} 张最旧图片`);
        items.length = keepCount;
      }

      // 过滤：按工作流 / 提示词搜索
      const workflow = String(req.query.workflow || '').trim();
      const q = String(req.query.q || '').trim().toLowerCase();
      const limitRaw = String(req.query.limit || '').trim();
      const limit = limitRaw === '' ? 0 : parseInt(limitRaw, 10);
      let filtered = items;
      if (workflow) filtered = filtered.filter((x) => x.workflowName === workflow);
      if (q) filtered = filtered.filter((x) => (x.prompt || '').toLowerCase().includes(q));
      if (Number.isFinite(limit) && limit > 0) filtered = filtered.slice(0, limit);

      // 工作流名列表（供前端下拉筛选）
      const workflowNames = [...new Set(items.map((x) => x.workflowName).filter(Boolean))].sort();

      res.json({ ok: true, total: items.length, count: filtered.length, workflowNames, items: filtered, removedBroken });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // 删除一张图片：删文件 + 清缓存索引 + 移除对应生图日志
  app.delete('/api/gallery/:filename', (req, res) => {
    try {
      const filename = path.basename(String(req.params.filename || ''));
      if (!filename || filename !== req.params.filename || !GALLERY_EXTS.has(path.extname(filename).toLowerCase())) {
        return res.status(400).json({ ok: false, error: '无效文件名' });
      }
      const filePath = path.join(process.cwd(), 'data', 'images', filename);
      let fileRemoved = false;
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        fileRemoved = true;
      }
      imageCache.remove(filename); // 清理缓存索引（图片可能不在缓存里，返回值不关键）
      const logRemoved = removeGenLogsByFilename(filename);
      res.json({ ok: true, fileRemoved, logRemoved });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

// --------- 生图 ---------
  // Tavo 正则替换出的 <img src=".../api/tavo/generate-image?prompt=..."> 走这个 GET 路由，
  // 必须返回真实 PNG 字节（不能用 JSON），否则浏览器渲染不出图。
  // --------- 局域网扫码访问 ---------
  /** 探测本机局域网 IPv4 地址（排除回环/APIPA），按常见网段排序 */
  function getLanAddresses(): Array<{ ip: string; iface: string; mac: string }> {
    const nets = os.networkInterfaces();
    const out: Array<{ ip: string; iface: string; mac: string }> = [];
    for (const [iface, infos] of Object.entries(nets)) {
      for (const info of infos ?? []) {
        if (info.family !== 'IPv4' || info.internal) continue;
        if (info.address.startsWith('169.254.')) continue; // APIPA 自动私有地址
        out.push({ ip: info.address, iface, mac: info.mac });
      }
    }
    const score = (ip: string): number => {
      if (ip.startsWith('192.168.')) return 3;
      if (ip.startsWith('10.')) return 2;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
      return 1;
    };
    out.sort((a, b) => score(b.ip) - score(a.ip));
    return out;
  }

  // 局域网地址列表（前端据此生成二维码，IP 变了每次请求都是最新的）
  app.get('/api/network', (_req, res) => {
    try {
      const port = configStore.load().localApiPort || 7861;
      const addresses = getLanAddresses().map((a) => ({
        ip: a.ip,
        iface: a.iface,
        url: `http://${a.ip}:${port}`,
      }));
      res.json({ ok: true, port, addresses });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // 二维码图片：?text=http://192.168.x.x:7861  → PNG
  app.get('/api/network/qrcode', async (req, res) => {
    try {
      const text = String(req.query.text || '').trim();
      if (!text) return res.status(400).json({ ok: false, error: '缺少 text 参数' });
      const buf = await QRCode.toBuffer(text, { width: 320, margin: 1, errorCorrectionLevel: 'M' });
      res.type('image/png').setHeader('Cache-Control', 'no-store').send(buf);
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // =============== ComfyUI 启动控制 ===============
  app.get('/api/comfy/status', (_req, res) => {
    res.json({ running: isComfyRunning() });
  });

  app.get('/api/comfy/models', async (_req, res) => {
    try {
      const cfg = configStore.load();
      const response = await fetch(`${cfg.comfyUrl.replace(/\/$/, '')}/object_info`);
      if (!response.ok) return res.status(502).json({ ok: false, error: '无法读取 ComfyUI 节点信息' });
      const info = await response.json() as Record<string, any>;
      const values = (node: string, input: string) => {
        const raw = info[node]?.input?.required?.[input]?.[0];
        return Array.isArray(raw) ? raw.map(String) : [];
      };
      res.json({
        checkpoints: values('CheckpointLoaderSimple', 'ckpt_name'),
        loras: values('LoraLoader', 'lora_name'),
        vaes: values('VAELoader', 'vae_name')
      });
    } catch (error) {
      res.status(502).json({ ok: false, error: String(error) });
    }
  });

  app.patch('/api/workflows/:id/model', (req, res) => {
    try {
      const name = String(req.body?.name ?? '');
      const kind = String(req.body?.kind ?? '');
      if (!name || !['checkpoint', 'lora', 'vae'].includes(kind)) {
        return res.status(400).json({ ok: false, error: '模型类型或名称无效' });
      }
      const profile = workflowManager.getActiveWorkflow()?.id === req.params.id
        ? workflowManager.getActiveWorkflow()
        : workflowManager.listWorkflows().find((item) => item.id === req.params.id);
      const nodes = Array.isArray(profile?.workflow?.nodes) ? profile.workflow.nodes as Array<{ id?: string | number; type?: string; widgets_values?: unknown[] }> : [];
      const types = kind === 'checkpoint'
        ? ['checkpointloadersimple', 'unetloader']
        : kind === 'lora' ? ['loraloader', 'loraloadermodelonly'] : ['vaeloader'];
      const node = nodes.find((item) => types.includes(String(item.type ?? '').replace(/\s+/g, '').toLowerCase()));
      if (!node) return res.status(404).json({ ok: false, error: '工作流中没有对应的模型节点' });
      const updated = workflowManager.updateNodeWidgets(req.params.id, String(node.id), [name, ...(node.widgets_values ?? []).slice(1)]);
      res.json({ ok: true, profile: updated });
    } catch (error) {
      res.status(400).json({ ok: false, error: String(error) });
    }
  });

  app.post('/api/comfy/start', (req, res) => {
    const cfg = configStore.load();
    const installPath = String(req.body?.installPath || cfg.comfyInstallPath || '');
    const port = cfg.comfyUrl ? new URL(cfg.comfyUrl).port : '8188';
    const result = startComfy(installPath, Number(port) || 8188);
    if (result.ok) {
      res.json({ ok: true, message: 'ComfyUI 启动中...' });
    } else {
      res.status(400).json({ ok: false, error: result.error });
    }
  });

  app.post('/api/comfy/stop', (_req, res) => {
    const result = stopComfy();
    res.json({ ok: true, message: result.error || '已停止' });
  });

  // 路由必须在 SPA 回退 app.get('*') 之前注册。
    // 轮询页：正则把 image###...### 替换成 <iframe src=".../api/tavo/poll?prompt=...">，
  // iframe 内部 JS 每 3 秒重新请求 generate-image，拿到真图（宽度>260）就显示并停止。
  // 这样绕开 Tavo 剥离 <img onload> 的问题——iframe 内部文档不受父页面 sanitize 影响。
  app.get('/api/tavo/poll', (req, res) => {
    try { fs.appendFileSync(path.join(process.cwd(), 'data', 'poll-debug.log'), `[${new Date().toISOString()}] POLL HIT prompt=${String(req.query.prompt||'').slice(0,40)} ua=${String(req.headers['user-agent']||'').slice(0,60)} referer=${String(req.headers['referer']||'').slice(0,60)}\n`, 'utf8'); } catch {}
    res.type('text/html').setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html,body{margin:0;padding:0;background:transparent;overflow:hidden}
  #wrap{width:100%;line-height:0;font-size:0}
  #loading{color:#888;font:13px/1.4 system-ui,sans-serif;padding:4px 12px;text-align:center;line-height:1.4;font-size:13px}
  #real{width:100%;height:auto;display:block;max-width:100%}
</style>
</head>
<body>
<div id="wrap"><div id="loading">\u751F\u6210\u4E2D\u2026</div><img id="real" style="display:none"></div>
<script>
(function(){
  // IndexedDB \u7F13\u5B58\uFF1A\u5B58/\u53D6 blob\uFF0C\u5237\u65B0\u4E0D\u91CD\u65B0\u4E0B\u8F7D\u56FE\u7247
  var DB_NAME = 'tavo_img_cache';
  function openDB() {
    return new Promise(function(resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function() { req.result.createObjectStore('images'); };
      req.onsuccess = function() { resolve(req.result); };
      req.onerror = function() { reject(req.error); };
    });
  }
  function storeBlob(key, blob) {
    openDB().then(function(db) {
      var tx = db.transaction('images', 'readwrite');
      tx.objectStore('images').put(blob, key);
    });
  }
  function loadBlob(key) {
    return openDB().then(function(db) {
      return new Promise(function(resolve) {
        var tx = db.transaction('images', 'readonly');
        var req = tx.objectStore('images').get(key);
        req.onsuccess = function() { resolve(req.result || null); };
        req.onerror = function() { resolve(null); };
      });
    });
  }
  var p = new URLSearchParams(location.search);
  var prompt = p.get('prompt') || '';
  var w = p.get('width') || '1024';
  var h = p.get('height') || '1024';
  var base = location.origin + '/api/tavo/generate-image';
  var tries = 0;
  function url(){ return base + '?prompt=' + encodeURIComponent(prompt) + '&width=' + w + '&height=' + h + '&_r=' + Date.now(); }
  function poll(){
    tries++;
    if(tries > 100){ return; }
    fetch(url(), { cache: 'force-cache' }).then(function(r){
      return r.blob();
    }).then(function(blob){
      // \u5360\u4F4D\u56FE\u7EA6 1.6KB\uFF0C\u771F\u56FE > 50KB\u3002\u7528\u5927\u5C0F\u5224\u65AD\u771F\u5047\u3002
      if(blob.size > 10000){
        var objUrl = URL.createObjectURL(blob);
        // \u5B58 IndexedDB \u907F\u514D\u5237\u65B0\u91CD\u65B0\u4E0B\u8F7D
        try { storeBlob(prompt, blob); } catch(e){}
        var real = document.getElementById('real');
        real.onload = function(){
          real.style.display = 'block';
          document.getElementById('loading').style.display = 'none';
          // \u901A\u77E5\u7236\u7A97\u53E3\u8C03\u6574 iframe \u9AD8\u5EA6\uFF08\u540C\u6E90\u53EF\u884C\uFF1B\u8DE8\u57DF\u5219\u7528 postMessage\uFF09
          try {
            var targetHeight = real.offsetHeight;
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'tavo-img-height', height: targetHeight }, '*');
            }
            // \u4E5F\u5C1D\u8BD5\u76F4\u63A5\u6539\u81EA\u8EAB iframe \u9AD8\u5EA6\uFF08\u67D0\u4E9B webview \u5141\u8BB8\uFF09
            if (window.frameElement) { window.frameElement.style.height = targetHeight + 'px'; }
          } catch(e){}
        };
        real.src = objUrl;
      } else {
        setTimeout(poll, 3000);
      }
    }).catch(function(){
      setTimeout(poll, 3000);
    });
  }
  // \u5237\u65B0\u65F6\u5148\u67E5 IndexedDB\uFF0C\u6709\u7F13\u5B58\u76F4\u63A5\u663E\u793A\uFF0C\u4E0D\u518D\u8BF7\u6C42\u670D\u52A1\u5668
  loadBlob(prompt).then(function(cachedBlob) {
    if (cachedBlob) {
      var objUrl = URL.createObjectURL(cachedBlob);
      var real = document.getElementById('real');
      real.src = objUrl;
      real.style.display = 'block';
      document.getElementById('loading').style.display = 'none';
    } else {
      poll();
    }
  });
})();
</script>
</body>
</html>`);
  });

  // Look up an already-generated image WITHOUT ever calling ComfyUI.
  //
  // Rendering a chat re-requests every <img>, and /api/tavo/generate-image
  // generates on a cache miss — so a re-render could silently start a 20s
  // generation. Clients use this endpoint to ask "is it done yet?" so they can
  // rewrite the message to a static /images/... URL once it is, which takes the
  // message off the generate-on-render path for good.
  //
  // Accepts one prompt (?prompt=) or many (POST {prompts:[...]}), and never
  // mutates anything.
  const lookupOne = (rawPrompt: unknown, req: express.Request) => {
    const prompt = String(rawPrompt ?? '').trim();
    if (!prompt) return { prompt: '', cached: false, error: '缺少 prompt' };
    // peek(), not lookup(): a read-only probe must not prune cache entries.
    const filename = imageCache.peek(prompt);
    if (!filename || !imageProxy.exists(filename)) {
      return { prompt, cached: false };
    }
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol).replace(/\s+/g, '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/\s+/g, '');
    const base = (host ? `${proto}://${host}` : configStore.load().publicBaseUrl || '').replace(/\/$/, '');
    return { prompt, cached: true, filename, url: `${base}/images/${filename}` };
  };

  app.get('/api/tavo/lookup', (req, res) => {
    try {
      const result = lookupOne(req.query.prompt, req);
      if (!result.prompt) return res.status(400).json({ ok: false, error: '缺少 prompt 参数' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(500).json({ ok: false, error: toUserFacingError(error).message });
    }
  });

  // Batch form: one round trip for a whole chat's worth of prompts.
  app.post('/api/tavo/lookup', (req, res) => {
    try {
      const raw = req.body?.prompts;
      if (!Array.isArray(raw)) {
        return res.status(400).json({ ok: false, error: '请提供 prompts 数组' });
      }
      if (raw.length > 200) {
        return res.status(400).json({ ok: false, error: 'prompts 数量超过 200 条上限' });
      }
      const results = raw.map((p) => lookupOne(p, req));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, results, cachedCount: results.filter((r) => r.cached).length });
    } catch (error) {
      res.status(500).json({ ok: false, error: toUserFacingError(error).message });
    }
  });

app.get('/api/tavo/generate-image', async (req, res) => {
    try { fs.appendFileSync(path.join(process.cwd(), 'data', 'poll-debug.log'), `[${new Date().toISOString()}] GEN HIT prompt=${String(req.query.prompt||'').slice(0,40)} cached=${imageCache.lookup(String(req.query.prompt||'').trim(), req.query.width?parseInt(String(req.query.width),10):undefined, req.query.height?parseInt(String(req.query.height),10):undefined) ? 'YES':'NO'} ua=${String(req.headers['user-agent']||'').slice(0,60)}\n`, 'utf8'); } catch {}
    // 兼容所有浏览器（含手机）：立即返回占位图让消息展开，后台生成真图存缓存。
    // 客户端重新请求同 URL 时命中缓存返回真图。
    const prompt = String(req.query.prompt ?? '').trim();
    if (!prompt) {
      // 200 for the same reason as failImage() below: this is an <img> source.
      res.status(200).type('image/png')
        .setHeader('X-Generate-Error', encodeURIComponent('缺少 prompt 参数'));
      res.setHeader('Cache-Control', 'no-store');
      res.send(errorPlaceholderPng());
      return;
    }
    // 优先使用请求中的 width/height（兼容 w/h）；未传时回退到工作流默认尺寸。
    const parseDim = (v: unknown): number | undefined => {
      if (v === undefined || v === null || String(v).trim() === '') return undefined;
      const n = parseInt(String(v), 10);
      return Number.isFinite(n) && n >= 256 && n <= 4096 ? n : undefined;
    };
    const width = parseDim(req.query.width ?? req.query.w);
    const height = parseDim(req.query.height ?? req.query.h);
    const negativePrompt = String(req.query.negativePrompt || req.query.neg || '').trim() || undefined;
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol).replace(/\s+/g, '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/\s+/g, '');
    const requestBaseUrl = host ? `${proto}://${host}` : undefined;

    // 1. 缓存命中：秒回真图
    const cachedFilename = imageCache.lookup(prompt, width, height);
    if (cachedFilename && imageProxy.exists(cachedFilename)) {
      res.type("image/png").setHeader("Cache-Control", "public, max-age=15552000");
      res.sendFile(imageProxy.path(cachedFilename));;
      return;
    }

    // 2. sync wait: generate real image, then return it directly.
    // <img> stays in loading state (with width/height reserved space, no collapse).
    // Once generated, real PNG returned in same response - no refresh needed.
    //
    // This endpoint is consumed by an <img> tag injected by the chat regex, so a
    // failure MUST still answer 200 with the placeholder PNG: the browser keeps
    // the image slot laid out and will re-request the same URL on the next
    // render, which is how "placeholder now, real image once it finishes" works.
    // Answering 4xx/5xx makes the browser show a broken-image icon and negative-
    // cache the URL, so the picture never appears.
    //
    // The real reason still travels in X-Generate-Error, and clients detect
    // failure by the placeholder's exact 240x50 dimensions rather than by status.
    // (The POST /api/tavo/generate path is different: it is called from script,
    // so it does return a real error status.)
    const failImage = (message: string, kind: string) => {
      res.status(200);
      res.type('image/png').setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Generate-Error', encodeURIComponent(message.slice(0, 300)));
      res.setHeader('X-Generate-Error-Kind', kind);
      res.send(errorPlaceholderPng());
    };

    try {
      await runGenerate(
        { prompt, width, height, negativePrompt },
        configStore, workflowManager, taskStore,
        comfyClient, imageProxy, imageCache,
        requestBaseUrl
      );
      const realFilename = imageCache.lookup(prompt, width, height);
      if (realFilename && imageProxy.exists(realFilename)) {
        res.type("image/png").setHeader("Cache-Control", "public, max-age=15552000");
        res.sendFile(imageProxy.path(realFilename));
      } else {
        failImage('ComfyUI 没有返回图片', 'unknown');
      }
    } catch (error) {
      const info = toUserFacingError(error);
      console.error('[generate-image] generate failed:', info.message);
      failImage(info.message, info.kind);
    }
  });
  app.post('/api/tavo/generate', async (req, res) => {
    try {
      const { prompt } = req.body;
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ ok: false, error: '请提供 prompt 字段' });
      }
      // 根据请求来源动态生成图片地址，让本机/局域网/公网设备都能正常访问
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol).replace(/\s+/g, '');
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/\s+/g, '');
      const requestBaseUrl = host ? `${proto}://${host}` : undefined;
      const force = req.body.force === true;
      const parseDim = (v: unknown): number | undefined => {
        if (v === undefined || v === null || String(v).trim() === '') return undefined;
        const n = parseInt(String(v), 10);
        return Number.isFinite(n) && n >= 256 && n <= 4096 ? n : undefined;
      };
      const width = parseDim(req.body.width ?? req.body.w);
      const height = parseDim(req.body.height ?? req.body.h);
      const negativePrompt = typeof req.body.negativePrompt === 'string'
        ? req.body.negativePrompt
        : (typeof req.body.neg === 'string' ? req.body.neg : undefined);
      const artist_tags = typeof req.body.artist_tags === 'string'
        ? req.body.artist_tags
        : undefined;
      const result = await runGenerate(
        { prompt, width, height, negativePrompt, artist_tags },
        configStore, workflowManager, taskStore,
        comfyClient, imageProxy, imageCache,
        requestBaseUrl,
        force
      );
      res.json({ ok: true, ...result });
    } catch (error) {
      // Translate ComfyUI's nested validation blob into one actionable line, and
      // keep the structured detail so the bridge UI / logs can still dig in.
      const info = toUserFacingError(error);
      console.error('[generate] failed:', info.message);
      res.status(500).json({ ok: false, error: info.message, kind: info.kind, detail: info.detail });
    }
  });

  app.post('/api/tavo/generate/queue', (req, res) => {
    try {
      const prompt = String(req.body?.prompt ?? '').trim();
      if (!prompt) return res.status(400).json({ ok: false, error: '请提供 prompt 字段' });
      const workflow = workflowManager.getActiveWorkflow();
      if (!workflow) return res.status(400).json({ ok: false, error: '还没有选择当前工作流' });
      const task = taskStore.create({ prompt, workflowId: workflow.id, workflowName: workflow.name });
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol).replace(/\s+/g, '');
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/\s+/g, '');
      const requestBaseUrl = host ? `${proto}://${host}` : undefined;
      generationQueue.enqueue({
        taskId: task.id,
        run: () => runGenerate(
          { prompt, negativePrompt: req.body?.negativePrompt, width: req.body?.width, height: req.body?.height, seed: req.body?.seed, batchSize: req.body?.batchSize, artist_tags: req.body?.artist_tags },
          configStore, workflowManager, taskStore, comfyClient, imageProxy, imageCache,
          requestBaseUrl, req.body?.force === true, task.id
        )
      });
      res.status(202).json({ ok: true, task });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // --------- 更新工作流节点参数 ---------
  app.post('/api/tavo/set-workflow-node', (req, res) => {
    try {
      const { nodeId, widgetIndex, value } = req.body;
      if (!nodeId || widgetIndex === undefined) {
        return res.status(400).json({ ok: false, error: '请提供 nodeId 和 widgetIndex' });
      }
      const workflow = workflowManager.getActiveWorkflow();
      if (!workflow) {
        return res.status(400).json({ ok: false, error: '还没有选择当前工作流' });
      }
      const widgets = Array.isArray(workflow.workflow?.nodes)
        ? workflow.workflow.nodes.find((n: any) => String(n.id) === String(nodeId))?.widgets_values
        : undefined;
      if (!widgets) {
        return res.status(400).json({ ok: false, error: `节点 ${nodeId} 不存在` });
      }
      if (widgetIndex < 0 || widgetIndex >= widgets.length) {
        return res.status(400).json({ ok: false, error: `widgetIndex ${widgetIndex} 超出范围` });
      }
      const newWidgets = [...widgets];
      newWidgets[widgetIndex] = value;
      workflowManager.updateNodeWidgets(workflow.id, String(nodeId), newWidgets);
      res.json({ ok: true, nodeId, widgetIndex, value });
    } catch (error) {
      res.status(500).json({ ok: false, error: String(error) });
    }
  });

  // --------- SPA 回退 ---------
  app.get('*', (_req, res) => {
    const indexPath = path.join(distDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
    } else {
      res.status(404).json({ error: '前端未编译，请先执行 npm run build' });
    }
  });

  return { app, configStore };
}
