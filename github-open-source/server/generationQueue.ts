import type { TaskStore } from './taskStore';

type QueueJob = { taskId: string; run: () => Promise<unknown> };

export class GenerationQueue {
  private readonly jobs: QueueJob[] = [];
  private active: QueueJob | null = null;

  constructor(private readonly taskStore: TaskStore, private readonly onCancelActive: () => Promise<void>) {}

  enqueue(job: QueueJob): void {
    this.jobs.push(job);
    void this.process();
  }

  cancel(taskId: string): boolean {
    const index = this.jobs.findIndex((job) => job.taskId === taskId);
    if (index >= 0) {
      this.jobs.splice(index, 1);
      this.taskStore.cancel(taskId);
      return true;
    }
    if (this.active?.taskId === taskId) {
      this.taskStore.cancel(taskId);
      void this.onCancelActive();
      return true;
    }
    return false;
  }

  private async process(): Promise<void> {
    if (this.active || this.jobs.length === 0) return;
    this.active = this.jobs.shift()!;
    try {
      await this.active.run();
    } catch (error) {
      if (this.taskStore.get(this.active.taskId)?.status !== 'cancelled') {
        this.taskStore.update(this.active.taskId, {
          status: 'failed',
          error: error instanceof Error ? error.message : '未知错误'
        });
      }
    } finally {
      this.active = null;
      if (this.jobs.length > 0) void this.process();
    }
  }
}
