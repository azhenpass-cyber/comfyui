import fs from 'node:fs';
import path from 'node:path';
import type { BridgeConfig } from './types';

/** Pony 专用默认正面提示词模板 */
const DEFAULT_POSITIVE_TEMPLATE = `score_9, score_8_up, score_7_up, rating_safe,
photorealistic, ultra realistic, raw photo, 8k uhd,
1girl, solo, beautiful young asian woman, 22 years old,
delicate east asian features, fair smooth skin, subtle skin pores and texture,
large expressive almond-shaped eyes, long black eyelashes, natural double eyelids,
straight black long hair with soft waves, side-parted bangs,
elegant small face, high cheekbones, soft jawline, natural pink lips,
minimal natural makeup, light blush,
close-up portrait, looking at viewer, gentle smile, soft expression,
soft natural window lighting, cinematic lighting, subtle catchlight in eyes,
sharp focus, highly detailed face, masterpiece, best quality`;

/** 固定负面提示词 */
const DEFAULT_NEGATIVE_PROMPT = `score_6, score_5, score_4, worst quality, low quality, normal quality, lowres,
bad anatomy, bad hands, missing fingers, extra digits, fewer digits, cropped,
ugly, deformed, mutated, poorly drawn face, poorly drawn hands,
bad proportions, unnatural body, extra limbs, cloned face, disfigured,
text, watermark, signature, jpeg artifacts, blurry.`;

export const defaultConfig: BridgeConfig = {
  publicDomain: '',
  publicBaseUrl: '',
  localApiPort: 7861,
  comfyUrl: 'http://127.0.0.1:8188/',
  comfyClientId: 'tavo-comfyui-bridge',
  tavoApiKey: 'change-me',
  requestTimeoutMs: 300_000,
  imageTimeoutMs: 30_000,
  maxConcurrentJobs: 1,
  resultMode: 'markdown',
  enableComfyCalls: false,
  logRequests: true,
  enableUpscale: true,
  comfyInstallPath: '',
  positivePromptTemplate: DEFAULT_POSITIVE_TEMPLATE,
  negativePrompt: DEFAULT_NEGATIVE_PROMPT,
  galleryKeepCount: 500
};

export class ConfigStore {
  constructor(private readonly filePath = path.join(process.cwd(), 'data', 'config.json')) {}

  load(): BridgeConfig {
    if (!fs.existsSync(this.filePath)) {
      return { ...defaultConfig };
    }

    const raw = fs.readFileSync(this.filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<BridgeConfig>;
    return { ...defaultConfig, ...parsed };
  }

  save(nextConfig: Partial<BridgeConfig>): BridgeConfig {
    const merged = { ...this.load(), ...nextConfig };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(merged, null, 2), 'utf-8');
    return merged;
  }
}
