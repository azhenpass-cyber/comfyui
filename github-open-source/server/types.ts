export type JsonObject = Record<string, any>;

export type WorkflowMapping = Partial<{
  prompt: string[];
  negativePrompt: string[];
  width: string[];
  height: string[];
  seed: string[];
  batchSize: string[];
}>;

export interface BridgeConfig {
  publicDomain: string;
  publicBaseUrl: string;
  localApiPort: number;
  comfyUrl: string;
  comfyClientId: string;
  tavoApiKey: string;
  requestTimeoutMs: number;
  imageTimeoutMs: number;
  maxConcurrentJobs: number;
  resultMode: 'url' | 'markdown' | 'text';
  enableComfyCalls: boolean;
  logRequests: boolean;
  /** 放大开关：开启时走工作流里的放大节点（ImageUpscaleWithModel 等），关闭时直接存原图、跳过放大，生图更快 */
  enableUpscale: boolean;
  comfyInstallPath: string;
  /** 正面提示词模板，AI 输出的内容会拼接到这个模板后面 */
  positivePromptTemplate: string;
  /** 固定负面提示词，所有生图统一使用 */
  negativePrompt: string;
  /** 画廊最多保留的图片张数（0 = 不限制）；超出时自动删除最旧的图片 */
  galleryKeepCount: number;
}

export interface WorkflowProfile {
  id: string;
  name: string;
  enabled: boolean;
  workflow: JsonObject;
  mapping: WorkflowMapping;
  description?: string;
  preferredTemplate?: string;
  lastPositivePrompt?: string;
  lastNegativePrompt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkflowSnapshot {
  workflowId: string;
  workflowName: string;
  workflow: JsonObject;
  mapping: WorkflowMapping;
  preferredTemplate?: string;
  createdAt: string;
}

export interface TavoGenerateRequest {
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
  batchSize?: number;
  artist_tags?: string;
}

export interface BridgeTask {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'timeout' | 'cancelled';
  prompt: string;
  workflowId: string;
  workflowName: string;
  createdAt: string;
  updatedAt: string;
  imageUrls: string[];
  error?: string;
}

export interface ComfyPromptResponse {
  prompt_id: string;
  number?: number;
  node_errors?: JsonObject;
}

export interface ComfyImageInfo {
  filename: string;
  subfolder: string;
  type: string;
}
