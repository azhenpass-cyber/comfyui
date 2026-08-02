import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import type { BridgeTask } from './types';

const MAX_TASKS = 200;

function getDefaultPath(): string {
  return path.join(process.cwd(), 'data', 'tasks.json');
}

export class TaskStore {
  private tasks = new Map<string, BridgeTask>();
  private _filePath: string | null;

  constructor(filePath?: string) {
    this._filePath = filePath ?? null;
    this.loadFromDisk();
  }

  private get filePath(): string {
    return this._filePath ?? getDefaultPath();
  }

  create(input: Pick<BridgeTask, 'prompt' | 'workflowId' | 'workflowName'>): BridgeTask {
    if (this.tasks.size >= MAX_TASKS) {
      const oldest = Array.from(this.tasks.values())
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, this.tasks.size - MAX_TASKS + 1);
      for (const task of oldest) {
        this.tasks.delete(task.id);
      }
    }
    const now = new Date().toISOString();
    const task: BridgeTask = {
      id: nanoid(12),
      status: 'queued',
      prompt: input.prompt,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      createdAt: now,
      updatedAt: now,
      imageUrls: []
    };

    this.tasks.set(task.id, task);
    this.saveToDisk();
    return { ...task };
  }

  update(id: string, patch: Partial<BridgeTask>): BridgeTask {
    const current = this.tasks.get(id);
    if (!current) {
      throw new Error('任务不存在：' + id);
    }

    const updated = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString()
    };

    this.tasks.set(id, updated);
    this.saveToDisk();
    return { ...updated };
  }

  get(id: string): BridgeTask | null {
    const task = this.tasks.get(id);
    return task ? { ...task } : null;
  }

  cancel(id: string): BridgeTask {
    const task = this.get(id);
    if (!task) throw new Error('任务不存在：' + id);
    if (task.status === 'succeeded' || task.status === 'failed' || task.status === 'cancelled') return task;
    return this.update(id, { status: 'cancelled', error: '任务已取消' });
  }

  list(limit = 0): BridgeTask[] {
    const all = Array.from(this.tasks.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return (limit > 0 ? all.slice(0, limit) : all)
      .map((task) => ({ ...task }));
  }

  private loadFromDisk(): void {
    try {
      const fp = this.filePath;
      if (!fs.existsSync(fp)) return;
      const raw = fs.readFileSync(fp, 'utf-8');
      const arr = JSON.parse(raw) as BridgeTask[];
      this.tasks = new Map(arr.map((t) => [t.id, t]));
    } catch {
      this.tasks = new Map();
    }
  }

  private saveToDisk(): void {
    try {
      const fp = this.filePath;
      const dir = path.dirname(fp);
      fs.mkdirSync(dir, { recursive: true });
      const arr = Array.from(this.tasks.values());
      const tmp = fp + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(arr, null, 2), 'utf-8');
      fs.renameSync(tmp, fp);
    } catch (e) {
      console.error('[TaskStore] saveToDisk failed:', e);
    }
  }
}
