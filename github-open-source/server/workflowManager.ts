import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowProfile, WorkflowSnapshot } from './types';

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class WorkflowManager {
  private workflows = new Map<string, WorkflowProfile>();
  private activeWorkflowId: string | null = null;

  constructor(private readonly filePath?: string) {
    this.loadFromDisk();
  }

  upsertWorkflow(profile: WorkflowProfile): WorkflowProfile {
    const now = new Date().toISOString();
    const existing = this.workflows.get(profile.id);
    const saved: WorkflowProfile = {
      ...clone(profile),
      lastPositivePrompt: profile.lastPositivePrompt ?? existing?.lastPositivePrompt,
      lastNegativePrompt: profile.lastNegativePrompt ?? existing?.lastNegativePrompt,
      createdAt: existing?.createdAt ?? profile.createdAt ?? now,
      updatedAt: now
    };

    this.workflows.set(saved.id, saved);

    if (!this.activeWorkflowId && saved.enabled) {
      this.activeWorkflowId = saved.id;
    }

    this.saveToDisk();
    return clone(saved);
  }

  listWorkflows(): WorkflowProfile[] {
    return Array.from(this.workflows.values()).map((profile) => clone(profile));
  }

  getActiveWorkflow(): WorkflowProfile | null {
    if (!this.activeWorkflowId) {
      return null;
    }

    const profile = this.workflows.get(this.activeWorkflowId);
    return profile ? clone(profile) : null;
  }

  setActiveWorkflow(id: string): WorkflowProfile {
    const profile = this.workflows.get(id);
    if (!profile) {
      throw new Error(`工作流不存在：${id}`);
    }

    if (!profile.enabled) {
      throw new Error(`工作流已停用：${profile.name}`);
    }

    this.activeWorkflowId = id;
    this.saveToDisk();
    return clone(profile);
  }

  /** 直接修改某个节点的 widgets_values（参数调节页用），保存后即时生效 */
  updateNodeWidgets(workflowId: string, nodeId: string, widgetsValues: unknown[]): WorkflowProfile {
    const profile = this.workflows.get(workflowId);
    if (!profile) {
      throw new Error(`工作流不存在：${workflowId}`);
    }
    const wf = clone(profile.workflow);
    const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    const node = nodes.find((n: any) => String(n.id) === String(nodeId));
    if (!node) {
      throw new Error(`节点不存在：${nodeId}`);
    }
    node.widgets_values = [...widgetsValues];
    profile.workflow = wf;
    profile.updatedAt = new Date().toISOString();
    this.workflows.set(workflowId, profile);
    this.saveToDisk();
    return clone(profile);
  }

  /** 批量修改多个节点的 widgets_values，只落盘一次（参数调节页批量保存用） */
  updateNodeWidgetsBatch(workflowId: string, updates: Array<{ nodeId: string; widgets: unknown[] }>): WorkflowProfile {
    const profile = this.workflows.get(workflowId);
    if (!profile) {
      throw new Error(`工作流不存在：${workflowId}`);
    }
    const wf = clone(profile.workflow);
    const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    for (const u of updates) {
      if (!u || !u.nodeId || !Array.isArray(u.widgets)) continue;
      const node = nodes.find((n: any) => String(n.id) === String(u.nodeId));
      if (!node) continue;
      node.widgets_values = [...u.widgets];
    }
    profile.workflow = wf;
    profile.updatedAt = new Date().toISOString();
    this.workflows.set(workflowId, profile);
    this.saveToDisk(); // 只写一次盘
    return clone(profile);
  }

  /** 更新工作流的映射配置（不影响 workflow 本体） */
  updateMapping(id: string, mapping: WorkflowProfile['mapping']): WorkflowProfile {
    const profile = this.workflows.get(id);
    if (!profile) {
      throw new Error(`工作流不存在：${id}`);
    }
    profile.mapping = clone(mapping);
    profile.updatedAt = new Date().toISOString();
    this.workflows.set(id, profile);
    this.saveToDisk();
    return clone(profile);
  }

  /** 更新工作流元信息（名称、描述、启用状态） */
  /** 保存该工作流上次使用的正/负面提示词（生图页输入框内容） */
  updatePrompts(id: string, positive: string | undefined, negative: string | undefined): WorkflowProfile {
    const profile = this.workflows.get(id);
    if (!profile) {
      throw new Error(`工作流不存在：${id}`);
    }
    if (positive !== undefined) profile.lastPositivePrompt = positive;
    if (negative !== undefined) profile.lastNegativePrompt = negative;
    profile.updatedAt = new Date().toISOString();
    this.workflows.set(id, profile);
    this.saveToDisk();
    return clone(profile);
  }

  updateMeta(id: string, meta: Partial<Pick<WorkflowProfile, 'name' | 'description' | 'enabled'>>): WorkflowProfile {
    const profile = this.workflows.get(id);
    if (!profile) {
      throw new Error(`工作流不存在：${id}`);
    }
    if (meta.name !== undefined) profile.name = meta.name;
    if (meta.description !== undefined) profile.description = meta.description;
    if (meta.enabled !== undefined) profile.enabled = meta.enabled;
    profile.updatedAt = new Date().toISOString();
    this.workflows.set(id, profile);
    this.saveToDisk();
    return clone(profile);
  }

  /** 删除工作流 */
  deleteWorkflow(id: string): void {
    if (!this.workflows.has(id)) {
      throw new Error(`工作流不存在：${id}`);
    }
    this.workflows.delete(id);
    if (this.activeWorkflowId === id) {
      const first = Array.from(this.workflows.values()).find((w) => w.enabled);
      this.activeWorkflowId = first?.id ?? null;
    }
    this.saveToDisk();
  }

  createActiveWorkflowSnapshot(): WorkflowSnapshot {
    const active = this.getActiveWorkflow();
    if (!active) {
      throw new Error('还没有选择当前工作流');
    }

    return {
      workflowId: active.id,
      workflowName: active.name,
      workflow: clone(active.workflow),
      mapping: clone(active.mapping),
      preferredTemplate: active.preferredTemplate || '',
      createdAt: new Date().toISOString()
    };
  }

  private loadFromDisk(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return;
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        activeWorkflowId: string | null;
        workflows: WorkflowProfile[];
      };

      this.activeWorkflowId = parsed.activeWorkflowId;
      this.workflows = new Map(parsed.workflows.map((workflow) => [workflow.id, workflow]));
    } catch (e) {
      console.error('[WorkflowManager] loadFromDisk 失败，使用空工作流:', e);
      this.activeWorkflowId = null;
      this.workflows = new Map();
    }
  }

  private saveToDisk(): void {
    if (!this.filePath) {
      return;
    }

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const data = JSON.stringify(
        {
          activeWorkflowId: this.activeWorkflowId,
          workflows: this.listWorkflows()
        },
        null,
        2
      );
      // 原子写入：先写临时文件，再 rename 覆盖目标文件，防止写入中途崩溃导致文件损坏
      const tmp = this.filePath + '.tmp';
      fs.writeFileSync(tmp, data, 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (e) {
      console.error('[WorkflowManager] saveToDisk 失败:', e);
    }
  }

  createBackup(id: string, backupDir: string): string {
    const profile = this.workflows.get(id);
    if (!profile) throw new Error(`工作流不存在：${id}`);
    fs.mkdirSync(backupDir, { recursive: true });
    const filename = `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(path.join(backupDir, filename), JSON.stringify(profile, null, 2), 'utf-8');
    return filename;
  }

  listBackups(id: string, backupDir: string): string[] {
    if (!fs.existsSync(backupDir)) return [];
    return fs.readdirSync(backupDir)
      .filter((name) => name.startsWith(id + '-') && name.endsWith('.json'))
      .sort()
      .reverse();
  }

  restoreBackup(id: string, filename: string, backupDir: string): WorkflowProfile {
    const safeName = path.basename(filename);
    if (safeName !== filename || !safeName.startsWith(id + '-') || !safeName.endsWith('.json')) {
      throw new Error('无效的备份文件');
    }
    const raw = fs.readFileSync(path.join(backupDir, safeName), 'utf-8');
    const profile = JSON.parse(raw) as WorkflowProfile;
    if (profile.id !== id) throw new Error('备份工作流不匹配');
    return this.upsertWorkflow(profile);
  }
}
