import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

interface CacheEntry {
  hash: string;
  prompt: string;
  width: number;
  height: number;
  filename: string;
  size: number; // 文件字节数，写入时记录，避免逐文件 stat
  createdAt: string;
}

function fmtBytes(bytes: number): string {
  return bytes >= 1_073_741_824
    ? `${(bytes / 1_073_741_824).toFixed(2)} GB`
    : `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export class ImageCache {
  private entries = new Map<string, CacheEntry>();
  private totalBytes = 0;
  private readonly metaPath: string;

  constructor(private readonly imageDir: string) {
    this.metaPath = path.join(imageDir, 'cache.json');
    this.load();
  }

  private load() {
    if (!fs.existsSync(this.metaPath)) return;
    try {
      const raw = fs.readFileSync(this.metaPath, 'utf-8');
      const list = JSON.parse(raw) as CacheEntry[];
      this.totalBytes = 0;
      for (const entry of list) {
        this.entries.set(entry.hash, entry);
        this.totalBytes += entry.size ?? 0;
      }
    } catch { /* 缓存文件损坏，忽略 */ }
  }

  private save() {
    const list = Array.from(this.entries.values());
    fs.writeFileSync(this.metaPath, JSON.stringify(list, null, 2), 'utf-8');
  }

  private hashKey(prompt: string, width?: number, height?: number): string {
    const normalized = prompt.trim().toLowerCase();
    const sizeKey = `${width ?? 0}x${height ?? 0}`;
    return createHash('md5').update(`${normalized}|${sizeKey}`).digest('hex');
  }

  lookup(prompt: string, width?: number, height?: number): string | null {
    const hash = this.hashKey(prompt, width, height);
    const entry = this.entries.get(hash);
    if (!entry) return null;
    const filePath = path.join(this.imageDir, entry.filename);
    if (!fs.existsSync(filePath)) {
      this.totalBytes -= entry.size;
      this.entries.delete(hash);
      this.save();
      return null;
    }
    return entry.filename;
  }

  /**
   * Same as lookup() but never mutates the cache. Read-only callers (such as the
   * /api/tavo/lookup endpoint, which can be polled) must not prune entries as a
   * side effect of asking a question.
   */
  peek(prompt: string, width?: number, height?: number): string | null {
    const entry = this.entries.get(this.hashKey(prompt, width, height));
    if (!entry) return null;
    return fs.existsSync(path.join(this.imageDir, entry.filename)) ? entry.filename : null;
  }

  record(prompt: string, width: number | undefined, height: number | undefined, filename: string) {
    const hash = this.hashKey(prompt, width, height);
    const filePath = path.join(this.imageDir, filename);
    const size = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
    const old = this.entries.get(hash);
    if (old) this.totalBytes -= old.size;
    this.entries.set(hash, {
      hash,
      prompt,
      width: width ?? 0,
      height: height ?? 0,
      filename,
      size,
      createdAt: new Date().toISOString()
    });
    this.totalBytes += size;
    this.save();
  }

  /** 快速统计（不读磁盘 — totalBytes 在 record/remove 时维护） */
  stats(limit = 20, offset = 0) {
    const all = Array.from(this.entries.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const slice = all.slice(offset, offset + limit);
    return {
      count: this.entries.size,
      totalBytes: this.totalBytes,
      totalSize: fmtBytes(this.totalBytes),
      entries: slice.map((e) => ({
        prompt: e.prompt.slice(0, 60),
        filename: e.filename,
        createdAt: e.createdAt
      }))
    };
  }

  clear() {
    for (const entry of this.entries.values()) {
      const filePath = path.join(this.imageDir, entry.filename);
      if (fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch { /* continue clearing metadata */ }
      }
    }
    this.totalBytes = 0;
    this.entries.clear();
    this.save();
  }

  remove(filename: string): boolean {
    const entry = Array.from(this.entries.values()).find((item) => item.filename === filename);
    if (!entry) return false;
    this.entries.delete(entry.hash);
    this.totalBytes = Math.max(0, this.totalBytes - entry.size);
    const filePath = path.join(this.imageDir, filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    this.save();
    return true;
  }
}

export const imageCache = new ImageCache(
  path.join(process.cwd(), 'data', 'images')
);
