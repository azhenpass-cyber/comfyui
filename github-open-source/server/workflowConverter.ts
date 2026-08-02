import type { JsonObject } from './types';

const widgetIndexMap: Record<string, Record<number, string>> = {
  CLIPTextEncode: { 0: 'text' },
  EmptyLatentImage: { 0: 'width', 1: 'height', 2: 'batch_size' },
  EmptyImage: { 0: 'width', 1: 'height', 2: 'batch_size' },
  EmptyLatentImageBatch: { 0: 'width', 1: 'height', 2: 'batch_size' },
  KSampler: { 0: 'seed', 2: 'steps', 3: 'cfg', 4: 'sampler_name', 5: 'scheduler', 6: 'denoise' },
  KSamplerAdvanced: { 0: 'add_noise', 1: 'noise_seed', 3: 'steps', 4: 'cfg', 5: 'sampler_name', 6: 'scheduler', 7: 'denoise', 8: 'return_with_leftover_noise' },
  SamplerCustom: { 1: 'noise_seed', 3: 'steps', 4: 'cfg', 5: 'sampler_name', 6: 'scheduler', 7: 'denoise' },
  SamplerCustomAdvanced: { 0: 'noise_seed', 2: 'steps', 3: 'cfg', 4: 'sampler_name', 5: 'scheduler', 6: 'denoise' },
  CheckpointLoaderSimple: { 0: 'ckpt_name' },
  CheckpointLoader: { 0: 'config_name', 1: 'ckpt_name' },
  SaveImage: { 0: 'filename_prefix' },
  UpscaleModelLoader: { 0: 'model_name' },
  CLIPSetLastLayer: { 0: 'stop_at_clip_layer' },
  'Power Lora Loader (rgthree)': {},
  LoraLoader: { 0: 'lora_name', 1: 'strength_model', 2: 'strength_clip' },
  LoraLoaderModelOnly: { 0: 'lora_name', 1: 'strength_model' },
  'LoraLoader|pysssss': { 0: 'lora_name', 1: 'strength_model', 2: 'strength_clip' },
  ImageUpscaleWithModel: {},
  ImageScale: { 0: 'upscale_method', 1: 'width', 2: 'height', 3: 'crop' },
  ImageScaleBy: { 0: 'upscale_method', 1: 'scale_by' },
  ImageScaleToTotalPixels: { 0: 'upscale_method', 1: 'total_pixels' },
  VAEDecode: {},
  VAEDecodeTiled: { 0: 'tile_size' },
  VAEEncode: {},
  PreviewImage: {},
  VAELoader: { 0: 'vae_name' },
  UNETLoader: { 0: 'unet_name', 1: 'weight_dtype' },
  UnetLoaderGGUF: { 0: 'unet_name', 1: 'weight_dtype' },
  CLIPLoader: { 0: 'clip_name', 1: 'type', 2: 'device' },
  DualCLIPLoader: { 0: 'clip_name1', 1: 'clip_name2', 2: 'type' },
  LoadImage: { 0: 'image', 1: 'upload' },
  LatentUpscale: { 0: 'upscale_method', 1: 'width', 2: 'height', 3: 'crop' },
  LatentUpscaleBy: { 0: 'upscale_method', 1: 'scale_by' },
  ModelSamplingDiscrete: { 0: 'sampling', 1: 'zsnr' },
  ModelSamplingContinuousEDM: { 0: 'sampling', 1: 'sigma_max', 2: 'sigma_min' },
  ModelSamplingStableCascade: { 0: 'shift' },
  'NSFWPromptSelector': {},
  ResolutionSelector: { 0: 'aspect_ratio', 1: 'megapixels', 2: 'multiple' },
  AnimaPromptPlus: { 0: 'quality_prompt', 1: 'artist_tags', 2: 'character_tags', 3: 'clothing_tags', 4: 'pose_tags', 5: 'background_tags', 6: 'extra_prompt', 7: 'separator' }
};

/** 把 ComfyUI 保存格式（含 nodes 数组）转为扁平对象，键为节点 ID */
export function flattenSavedWorkflow(workflow: JsonObject): JsonObject {
  const nodes = workflow.nodes;
  if (!Array.isArray(nodes)) {
    return workflow;
  }

  const result: JsonObject = {};
  for (const node of nodes) {
    const nodeId = String(node.id);
    const linkInputs: Record<string, number> = {};
    if (Array.isArray(node.inputs)) {
      for (const input of node.inputs) {
        if (input.link != null) {
          linkInputs[input.name] = input.link;
        }
      }
    }
    const widgetInputs = Array.isArray(node.inputs)
      ? node.inputs.filter((input: any) => input && input.link == null).map((input: any) => String(input.name ?? '')).filter(Boolean)
      : [];
    result[nodeId] = {
      class_type: node.type,
      widgets_values: Array.isArray(node.widgets_values) ? [...node.widgets_values] : [],
      // ComfyUI 保存格式也会把普通 widget 的真实输入名放在 inputs 中。
      // 未知节点没有固定 widgetIndexMap 时，用它避免转换成空 inputs。
      _widgetInputs: widgetInputs,
      _links: linkInputs
    };
  }

  result._apiLinks = Array.isArray(workflow.links) ? [...workflow.links] : [];
  return result;
}

/** 把扁平 workflow 转为 ComfyUI API prompt 格式 */
/**
 * 剔除 ComfyUI 工作流里被绕过（mode=4）的节点，并把连线按类型穿透接回去。
 * UI 里绕过的节点不会执行，而是把输入直连到输出；提交 API 时必须移除这些节点，
 * 否则会因必填输入缺失而报 400。只处理保存格式（含 nodes[] / links[]）。
 */
export function stripBypassedNodes(workflow: JsonObject): JsonObject {
  const nodes: any[] = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  const links: any[] = Array.isArray(workflow.links) ? workflow.links : [];
  if (nodes.length === 0 || links.length === 0) return workflow;
  if (!nodes.some((n) => n.mode === 4)) return workflow;

  const byId = new Map<any, any>(nodes.map((n) => [n.id, n]));
  const isBypassed = (id: any) => byId.get(id)?.mode === 4;

  // 每个节点的入边 link 列表：[id, from_node, from_slot, to_node, to_slot, type]
  const incomingByNode = new Map<any, any[]>();
  for (const l of links) {
    if (!Array.isArray(l) || l.length < 6) continue; // 跳过无效 link
    const arr = incomingByNode.get(l[3]) || [];
    arr.push(l);
    incomingByNode.set(l[3], arr);
  }

  // 递归解析绕过节点的真实来源：顺着同类型入边向上找，直到遇到未绕过的节点
  function resolveSource(bypassedNode: any, type: string, visited: Set<any> = new Set()): { node: any; slot: number } | null {
    if (visited.has(bypassedNode)) return null; // 环检测：防止 bypassed 节点互相指向导致栈溢出
    visited.add(bypassedNode);
    const inc = incomingByNode.get(bypassedNode) || [];
    const match = inc.find((l) => l[5] === type) || inc[0];
    if (!match) return null;
    const upNode = match[1];
    if (isBypassed(upNode)) return resolveSource(upNode, match[5] || type, visited);
    return { node: upNode, slot: match[2] };
  }

  const newLinks: any[] = [];
  for (const l of links) {
    const [id, fromNode, fromSlot, toNode, toSlot, type] = l;
    if (isBypassed(toNode)) continue; // 丢掉进入绕过节点的边
    if (isBypassed(fromNode)) {
      const src = resolveSource(fromNode, type);
      if (!src) continue; // 绕过节点无匹配入边，下游悬空，丢弃
      newLinks.push([id, src.node, src.slot, toNode, toSlot, type]);
    } else {
      newLinks.push([...l]);
    }
  }

  const newNodes = nodes.filter((n) => n.mode !== 4);
  return { ...workflow, nodes: newNodes, links: newLinks };
}

function coerceWidgetValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  return value;
}

function dynamicWidgetInputs(data: JsonObject, known: Record<string, unknown>): JsonObject {
  const widgets = Array.isArray(data.widgets_values) ? data.widgets_values : [];
  const names = Array.isArray(data._widgetInputs) ? data._widgetInputs.map(String).filter(Boolean) : [];
  const inputs: JsonObject = {};
  // 只在数量一致时使用动态名称，避免把 divider/header 等 UI 值错位写入 API。
  if (names.length === widgets.length) {
    names.forEach((name, index) => {
      if (!(name in known)) inputs[name] = coerceWidgetValue(widgets[index]);
    });
  }
  return inputs;
}

export function toApiPrompt(flatWorkflow: JsonObject): JsonObject {
  const linkMap: Record<number, number[]> = {};
  const apiLinks = flatWorkflow._apiLinks as Array<number[]> || [];
  for (const link of apiLinks) {
    if (Array.isArray(link) && link.length >= 6) {
      linkMap[link[0]] = link;
    }
  }

  const apiPrompt: JsonObject = {};
  for (const [key, nodeData] of Object.entries(flatWorkflow)) {
    if (key === '_apiLinks') continue;
    if (!nodeData || typeof nodeData !== 'object') continue; // 跳过无效节点
    const data = nodeData as JsonObject;
    const classType = data.class_type as string;
    if (!classType || typeof classType !== 'string') continue; // 跳过无 class_type 的节点
    // API 格式节点已经带有 inputs：未知节点必须原样保留，不能重建成空对象。
    const inputs: JsonObject = data.inputs && typeof data.inputs === 'object' && !Array.isArray(data.inputs)
      ? { ...(data.inputs as JsonObject) }
      : {};

    // ComfyUI 保存格式的 class_type 可能带空格（如 "Upscale Model Loader"），
    // 而 API 格式用 PascalCase 无空格（如 "UpscaleModelLoader"），自动归一化匹配。
    const normalizedType = classType.replace(/\s+/g, '');
    const widgetMap = widgetIndexMap[classType] || widgetIndexMap[normalizedType] || {};
    const wv = data.widgets_values as unknown[];
    if (Array.isArray(wv)) {
      for (let i = 0; i < wv.length; i++) {
        const name = widgetMap[i];
        if (name) {
          const val = wv[i];
          if (['batch_size', 'seed', 'steps', 'cfg', 'megapixels', 'multiple'].includes(name)) {
            inputs[name] = Number(val);
          } else {
            inputs[name] = val;
          }
        }
      }
    }

    // rgthree Power Lora Loader：每个含 lora 字段的槽位对象序列化为 lora_N 输入。
    // widget 名为 lora_1, lora_2 ...（按出现顺序，跳过 divider/header 等非 LoRA 槽位）。
    // serializeValue 返回 {on, lora, strength, strengthTwo}，strengthTwo 仅在双强度模式下存在。
    if (classType === 'Power Lora Loader (rgthree)' && Array.isArray(wv)) {
      let loraIdx = 0;
      for (const slot of wv) {
        if (slot && typeof slot === 'object' && 'lora' in slot) {
          loraIdx++;
          const s = slot as Record<string, unknown>;
          if (s.on === false) continue; // 关闭的 LoRA 不传
          const serialized: Record<string, unknown> = {
            on: s.on ?? true,
            lora: s.lora,
            strength: s.strength ?? 1
          };
          if (s.strengthTwo !== undefined && s.strengthTwo !== null) {
            serialized.strengthTwo = s.strengthTwo;
          }
          inputs['lora_' + loraIdx] = serialized;
        }
      }
    }

    Object.assign(inputs, dynamicWidgetInputs(data, inputs));

    if (data._links && typeof data._links === 'object') {
      for (const [inputName, linkId] of Object.entries(data._links as Record<string, unknown>)) {
        const link = linkMap[Number(linkId)];
        if (link) {
          inputs[inputName] = [String(link[1]), link[2]];
        }
      }
    }

    apiPrompt[key] = { class_type: classType, inputs };
  }

  return apiPrompt;
}

/**
 * 旁路工作流里的放大节点：把 ImageUpscaleWithModel / ImageScale 等放大节点从链路中摘掉，
 * 让下游（SaveImage 等）直连放大节点的上游（VAEDecode 输出），跳过放大、直接存原图。
 *
 * 只操作 ComfyUI 保存格式（含 nodes[] 和 links[] 的 workflow 对象），返回新的 workflow 副本。
 */
export function bypassUpscale(workflow: JsonObject): JsonObject {
  const nodes: any[] = Array.isArray(workflow.nodes) ? [...workflow.nodes] : [];
  const links: any[] = Array.isArray(workflow.links) ? workflow.links.map((l: any) => [...l]) : [];

  // 放大类节点类型（归一化后匹配，去空格转小写）
  const upscaleTypes = new Set([
    'imageupscalewithmodel',
    'imagescale',
    'imagescaleby',
    'imagescaletototalpixels',
    'imagescaleratio'
  ]);

  // 找出所有放大节点 id
  const upscaleIds = new Set<number | string>(
    nodes
      .filter((n) => upscaleTypes.has(String(n.type).replace(/\s+/g, '').toLowerCase()))
      .map((n) => n.id)
  );

  if (upscaleIds.size === 0) return workflow; // 没有放大节点，原样返回

  // 构建 linkId -> link 映射
  const linkMap = new Map<number, any[]>();
  for (const link of links) linkMap.set(link[0], link);

  // 构建节点的输入 link 查找：nodeId -> { inputName: linkId }
  // 以及放大节点输出 slot -> 上游 linkId
  const nodeInputLinks = new Map<string, Map<string, number>>();
  for (const node of nodes) {
    const inputs = new Map<string, number>();
    if (Array.isArray(node.inputs)) {
      for (const inp of node.inputs) {
        if (inp.link != null) inputs.set(inp.name, inp.link);
      }
    }
    nodeInputLinks.set(String(node.id), inputs);
  }

  // 对每个放大节点：找到它第一个 IMAGE/LATENT 输入 link（上游来源）
  // 构建 linkId -> link 映射（用于判断输入类型）
  const linkById = new Map<number, any[]>();
  for (const link of links) linkById.set(link[0], link);

  const upscaleRedirect = new Map<string, number>(); // upscaleId -> upstreamLinkId
  for (const uid of upscaleIds) {
    const inputs = nodeInputLinks.get(String(uid));
    if (!inputs) continue;
    // 优先找 IMAGE 或 LATENT 类型的输入（真正的图像来源），而非 UPSCALE_MODEL
    for (const [, lid] of inputs) {
      const lk = linkById.get(lid);
      if (lk && (lk[5] === 'IMAGE' || lk[5] === 'LATENT')) {
        upscaleRedirect.set(String(uid), lid);
        break;
      }
    }
    // 兜底：没找到 IMAGE/LATENT 就用第一个输入
    if (!upscaleRedirect.has(String(uid))) {
      const firstLink = inputs.values().next();
      if (firstLink && firstLink.value != null) {
        upscaleRedirect.set(String(uid), firstLink.value);
      }
    }
  }

  // 对每条 link：如果 from_node 是放大节点，需要重定向
  // link 结构：[linkId, from_node, from_slot, to_node, to_slot, type]
  const linksToRemove = new Set<number>();

  for (const link of links) {
    const [linkId, fromNode, , toNode, , linkType] = link;
    if (upscaleIds.has(fromNode)) {
      // 这条 link 从放大节点出来 —— 需要重定向：把 to_node 的输入改成放大节点的上游
      const upstreamLinkId = upscaleRedirect.get(String(fromNode));
      if (upstreamLinkId != null && upstreamLinkId !== linkId) {
        // 找到下游节点（to_node）对应的输入 slot
        const toNodeData = nodes.find((n) => n.id === toNode);
        if (toNodeData && Array.isArray(toNodeData.inputs)) {
          for (const inp of toNodeData.inputs) {
            if (inp.link === linkId) {
              // 把下游节点的输入 link 指向上游
              inp.link = upstreamLinkId;
              break;
            }
          }
        }
      }
      linksToRemove.add(linkId);
    }
  }

  // 同时移除放大节点的输入 links（从 UpscaleModelLoader 等辅助节点过来的）
  // 但要保留被重定向目标（下游 SaveImage 等）现在依赖的上游 IMAGE/LATENT link
  for (const uid of upscaleIds) {
    const inputs = nodeInputLinks.get(String(uid));
    if (inputs) {
      for (const [, lid] of inputs) {
        if (!upscaleRedirect.has(String(uid)) || lid !== upscaleRedirect.get(String(uid))) {
          linksToRemove.add(lid);
        }
      }
    }
  }

  // 过滤掉被删除的 links 和放大节点
  const finalLinks = links.filter((l) => !linksToRemove.has(l[0]));
  const finalNodes = nodes.filter((n) => !upscaleIds.has(n.id));

  return { ...workflow, nodes: finalNodes, links: finalLinks };
}
