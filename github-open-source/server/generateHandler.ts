import type { ComfyClient } from './comfyClient';
import type { ConfigStore } from './configStore';
import type { ImageCache } from './imageCache';
import type { ImageProxy } from './imageProxy';
import type { TaskStore } from './taskStore';
import type { TavoGenerateRequest } from './types';
import type { WorkflowManager } from './workflowManager';
import { applyTavoRequestToWorkflow } from './requestMapper';
import { bypassUpscale, flattenSavedWorkflow, stripBypassedNodes, toApiPrompt } from './workflowConverter';
import { captureGenLogFromImage, appendGenLog, createPendingGenLog, updateGenLog } from './generationLogger';
import { toUserFacingError } from './comfyError.js';


/** 工作流级固定提示词前缀（仅 preferredTemplate 有值的工作流生效，例如「一个执念」） */
function applyPromptPrefix(prefix: string | undefined, prompt: string): string {
  const body = String(prompt || '').trim();
  const head = String(prefix || '').trim();
  if (!head) return body;
  if (!body) return head;
  const norm = (t: string) => t.replace(/\s+/g, ' ').replace(/,\s*/g, ', ').trim().toLowerCase();
  const bodyN = norm(body);
  const headN = norm(head).replace(/,$/, '');
  if (bodyN.startsWith(headN)) return body; // 已带前缀则不重复
  // 固定开头后换行，方便接 masterpiece / BREAK 等段落
  return head.endsWith(',') || head.endsWith('\n') ? `${head}\n${body}` : `${head},\n${body}`;
}

function formatResult(mode: 'url' | 'markdown' | 'text', publicBaseUrl: string, filename: string): string {
  const imageUrl = `${publicBaseUrl.replace(/\/$/, '')}/images/${filename}`;
  if (mode === 'url' || mode === 'text') {
    return imageUrl;
  }
  return `![ComfyUI生成图片](${imageUrl})`;
}

/** 正在进行中的生图任务去重：相同 prompt+尺寸 只生一次 */
const inflight = new Map<string, Promise<{ imageUrl: string; markdown: string; cached: boolean }>>();

function inflightKey(prompt: string, width?: number, height?: number): string {
  return `${prompt.trim().toLowerCase()}|${width || 1024}x${height || 1024}`;
}

export async function runGenerate(
  input: TavoGenerateRequest,
  configStore: ConfigStore,
  workflowManager: WorkflowManager,
  taskStore: TaskStore,
  comfyClient: ComfyClient,
  imageProxy: ImageProxy,
  imageCache: ImageCache,
  requestBaseUrl?: string,
  force = false,
  taskId?: string
): Promise<{ imageUrl: string; markdown: string; cached: boolean }> {
  const config = configStore.load();
  const snapshot = workflowManager.createActiveWorkflowSnapshot();

  // 根据请求来源动态决定图片地址：优先用调用者自己的 Host，回退到配置的公网地址
  const baseUrl = (requestBaseUrl || config.publicBaseUrl || '').replace(/\/$/, '');

  if (!config.enableComfyCalls) {
    throw new Error('安全模式已开启：当前禁止调用 ComfyUI。请在软件配置里确认后再启用真实生图。');
  }

  // 1. 先查缓存（用 AI 原始 prompt 查，不包含模板）
  const cachedFilename = imageCache.lookup(input.prompt, input.width, input.height);
  if (cachedFilename && !force && imageProxy.exists(cachedFilename)) {
    // 缓存命中也记一条日志，否则「生图日志」会像没检测到这次生成
    try {
      const genLog = captureGenLogFromImage(imageProxy.path(cachedFilename), snapshot.workflowName, cachedFilename);
      appendGenLog(genLog);
    } catch (e) {
      console.error('[GenLogger] cache-hit log failed:', e);
    }
    const imageUrl = `${baseUrl}/images/${cachedFilename}`;
    const markdown = formatResult(config.resultMode, baseUrl, cachedFilename);
    return { imageUrl, markdown, cached: true };
  }

  // 2. 查去重（force 模式跳过，允许重复生图）
  const key = inflightKey(input.prompt, input.width, input.height);
  const existing = inflight.get(key);
  if (existing && !force) {
    return existing;
  }

  // 3. 真正调 ComfyUI 生图
  const promise = doGenerate(input, config, snapshot, taskStore, comfyClient, imageProxy, imageCache, baseUrl, taskId)
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

async function doGenerate(
  input: TavoGenerateRequest,
  config: { publicBaseUrl: string; resultMode: 'url' | 'markdown' | 'text'; positivePromptTemplate: string; negativePrompt: string; enableUpscale: boolean },
  snapshot: ReturnType<WorkflowManager['createActiveWorkflowSnapshot']>,
  taskStore: TaskStore,
  comfyClient: ComfyClient,
  imageProxy: ImageProxy,
  imageCache: ImageCache,
  baseUrl: string,
  taskId?: string
): Promise<{ imageUrl: string; markdown: string; cached: boolean }> {
  const task = taskId ? taskStore.get(taskId) : null;
  const activeTask = task ?? taskStore.create({
    prompt: input.prompt,
    workflowId: snapshot.workflowId,
    workflowName: snapshot.workflowName
  });

  if (activeTask.status === 'cancelled') throw new Error('任务已取消');
  taskStore.update(activeTask.id, { status: 'running' });

  // 请求一到就进生图日志（pending），前端立刻可见
  const pendingLog = createPendingGenLog({
    workflowName: snapshot.workflowName,
    positivePrompt: input.prompt,
    negativePrompt: input.negativePrompt,
    width: input.width,
    height: input.height,
    batchSize: input.batchSize,
  });

  try {
    // 放大开关：关闭时旁路掉工作流里的放大节点（ImageUpscaleWithModel 等）
    let workflowForGen = stripBypassedNodes(snapshot.workflow);
    if (config.enableUpscale === false) {
      workflowForGen = bypassUpscale(workflowForGen);
    }
    const flatWorkflow = flattenSavedWorkflow(workflowForGen);

    // 提示词原样使用，不再自动拼接模板或覆盖负面词（模板面板已移除）
    const modifiedInput: TavoGenerateRequest = {
      ...input,
      prompt: applyPromptPrefix(snapshot.preferredTemplate, input.prompt?.trim() || '')
    };

    const modifiedWorkflow = applyTavoRequestToWorkflow(flatWorkflow, snapshot.mapping, modifiedInput, snapshot.workflowId);
    const apiPrompt = toApiPrompt(modifiedWorkflow);
    const promptResponse = await comfyClient.submitPrompt(apiPrompt);
    const images = await comfyClient.waitForImages(promptResponse.prompt_id);

    if (images.length === 0) {
      throw new Error('ComfyUI 没有返回图片');
    }

    const image = images[0];
    const buffer = await comfyClient.downloadImage(image);
    const ext = image.filename.split('.').pop() || 'png';
    if (taskStore.get(activeTask.id)?.status === 'cancelled') throw new Error('任务已取消');
    const savedFilename = imageProxy.save(activeTask.id, buffer, ext);

    // 缓存用 AI 原始 prompt 做 key（不含模板），这样 Tavo 重新加载时能命中
    imageCache.record(input.prompt, input.width, input.height, savedFilename);

    const genLog = captureGenLogFromImage(imageProxy.path(savedFilename), snapshot.workflowName, savedFilename);
    // 用完成数据覆盖同一条 pending，保持“请求即显示”的连续性
    if (!updateGenLog(pendingLog.id, { ...genLog, id: pendingLog.id, status: 'done' })) {
      appendGenLog({ ...genLog, status: 'done' });
    }

    const imageUrl = `${baseUrl}/images/${savedFilename}`;
    const markdown = formatResult(config.resultMode, baseUrl, savedFilename);

    taskStore.update(activeTask.id, { status: 'succeeded', imageUrls: [imageUrl] });

    return { imageUrl, markdown, cached: false };
  } catch (error) {
    if (taskStore.get(activeTask.id)?.status === 'cancelled') throw error;
    const info = toUserFacingError(error);
    taskStore.update(activeTask.id, {
      status: 'failed',
      error: info.message
    });
    // Without this the log row stays "pending" forever and the bridge UI looks
    // like the request was never processed. Record why it stopped.
    updateGenLog(pendingLog.id, { status: 'failed', error: info.message });
    throw error;
  }
}
