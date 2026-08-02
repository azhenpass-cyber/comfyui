import type { JsonObject, TavoGenerateRequest, WorkflowMapping } from './types';

const requestKeyMap = {
  prompt: 'prompt',
  negativePrompt: 'negativePrompt',
  width: 'width',
  height: 'height',
  seed: 'seed',
  batchSize: 'batchSize',
  artist_tags: 'artist_tags'
} as const;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function setByPath(target: JsonObject, path: string[], value: unknown): void {
  if (!path.length) {
    throw new Error('参数映射路径不能为空');
  }

  let cursor: JsonObject = target;
  for (const key of path.slice(0, -1)) {
    if (cursor[key] === undefined || cursor[key] === null || typeof cursor[key] !== 'object') {
      cursor[key] = {};
    }
    cursor = cursor[key];
  }

  cursor[path[path.length - 1]] = value;
}

/**
 * 把 Tavo 请求套用到工作流上。
 * prompt 原样传入，不做任何清洗。
 */
export function applyTavoRequestToWorkflow(
  workflow: JsonObject,
  mapping: WorkflowMapping,
  request: TavoGenerateRequest,
  workflowId = ''
): JsonObject {
  const nextWorkflow = clone(workflow);

  let effectiveRequest = request;

  // Pony 工作流：负面词固定死（不管 AI 发什么都覆盖）
  const isPony = workflowId.toLowerCase().includes('pony');
  const PONY_FIXED_NEGATIVE = 'score_6, score_5, score_4, source_cartoon, source_anime, 3d, cg, render, illustration, worst quality, low quality, bad anatomy, bad hands, extra fingers, fewer fingers, deformed fingers, mutated hands, bad genitalia, wrong anatomy, merged bodies, conjoined, extra limbs, missing limbs, duplicate, cloned face, disfigured, ugly, plastic skin, waxy skin, asymmetrical face, cross-eyed, overexposed, underexposed, harsh shadows, blurry, watermark, text, signature, female only, multiple girls, extra girls, missing girls, censored';
  if (isPony) {
    effectiveRequest = { ...effectiveRequest, negativePrompt: PONY_FIXED_NEGATIVE };
  }

  for (const [mappingKey, requestKey] of Object.entries(requestKeyMap)) {
    // 负面词：如果 request 传了就写入工作流负面节点，没传就跳过保持工作流原值
    const path = mapping[mappingKey as keyof WorkflowMapping];
    let value = effectiveRequest[requestKey as keyof TavoGenerateRequest];

    // seed 特殊处理：如果 request 没传 seed，自动生成随机值
    // ComfyUI API 格式不支持 control_after_generate: randomize，固定 seed 会导致重复出图
    if (mappingKey === 'seed' && (value === undefined || value === null)) {
      value = Math.floor(Math.random() * 1e12);
      // 同时把 control_after_generate 设为 fixed，避免 UI 残留 randomize 干扰
      if (path && path.length >= 3) {
        try {
          const cagPath = [...path.slice(0, -1), String(Number(path[path.length - 1]) + 1)];
          setByPath(nextWorkflow, cagPath, 'fixed');
        } catch {
          // control_after_generate 位置可能不固定，忽略错误
        }
      }
    }

    if (path && value !== undefined && value !== null && value !== '') {
      setByPath(nextWorkflow, path, value);
    }
  }

  return nextWorkflow;
}
