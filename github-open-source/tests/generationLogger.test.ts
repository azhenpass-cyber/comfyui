import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveNodeTextOutput } from '../server/generationLogger';

// 从真实生图 PNG 提取的 ComfyUI API prompt graph（含 AnimaPromptPlus 连线引用）
const fixturePath = path.join(__dirname, 'fixtures', 'anima-png-prompt.json');
const realGraph = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));

// 纯 ASCII 的 AnimaPromptPlus graph（避免中文编码干扰，验证拼接逻辑）
const asciiGraph = {
  '154': {
    class_type: 'AnimaPromptPlus',
    inputs: {
      quality_prompt: 'masterpiece, best quality',
      artist_tags: '@eric (tianqijiang), by studio ghibli',
      character_tags: '1girl, silver hair',
      clothing_tags: 'school uniform',
      pose_tags: 'looking at viewer',
      background_tags: 'rainy street',
      extra_prompt: 'cinematic lighting, neon lights',
      separator: ', ',
    },
  },
  '166': {
    class_type: 'CLIPTextEncode',
    inputs: {
      text: ['154', 0],
      clip: ['164', 0],
    },
  },
  '163': {
    class_type: 'CLIPTextEncode',
    inputs: {
      text: 'worst quality, low quality',
      clip: ['164', 0],
    },
  },
};

describe('resolveNodeTextOutput - AnimaPromptPlus 连线引用解析', () => {
  it('修复前 CLIPTextEncode.text=["154",0] 会变成 "154,0"，修复后正确还原拼接文本', () => {
    const result = resolveNodeTextOutput(asciiGraph, '166');

    // 修复前是 "154,0"，修复后应该是拼接后的完整文本
    expect(result).not.toBe('154,0');
    expect(result).not.toContain('154,0');

    // 包含所有分区的内容
    expect(result).toContain('masterpiece');
    expect(result).toContain('@eric (tianqijiang)');
    expect(result).toContain('@studio ghibli');
    expect(result).toContain('1girl');
    expect(result).toContain('silver hair');
    expect(result).toContain('school uniform');
    expect(result).toContain('looking at viewer');
    expect(result).toContain('rainy street');
    expect(result).toContain('cinematic lighting');
    expect(result).toContain('neon lights');
  });

  it('拼接顺序：quality -> artist -> character -> clothing -> pose -> background -> extra', () => {
    const result = resolveNodeTextOutput(asciiGraph, '166');

    const qIdx = result.indexOf('masterpiece');
    const aIdx = result.indexOf('@eric');
    const cIdx = result.indexOf('1girl');
    const clIdx = result.indexOf('school uniform');
    const pIdx = result.indexOf('looking at viewer');
    const bIdx = result.indexOf('rainy street');
    const eIdx = result.indexOf('cinematic lighting');

    expect(qIdx).toBeLessThan(aIdx);
    expect(aIdx).toBeLessThan(cIdx);
    expect(cIdx).toBeLessThan(clIdx);
    expect(clIdx).toBeLessThan(pIdx);
    expect(pIdx).toBeLessThan(bIdx);
    expect(bIdx).toBeLessThan(eIdx);
  });

  it('artist_tags 的 @ 归一化：@eric 和 by foo 都变成 @eric, @foo', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlus',
        inputs: {
          quality_prompt: '',
          artist_tags: 'eric, by studio ghibli, @foo',
          character_tags: '',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: '',
          separator: ', ',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    // separator ", ".trim() === "," 触发特殊分支：用 ", " 连接并加尾逗号
    expect(result).toBe('@eric, @studio ghibli, @foo, ');
  });

  it('直接字符串的 CLIPTextEncode 不受影响（负面提示词）', () => {
    const result = resolveNodeTextOutput(asciiGraph, '163');
    expect(result).toBe('worst quality, low quality');
  });

  it('多行/换行提示词被扁平化为逗号分隔', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlus',
        inputs: {
          quality_prompt: 'line1\nline2\rline3',
          artist_tags: '',
          character_tags: '',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: '',
          separator: ', ',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    // separator ", ".trim() === "," 触发特殊分支：用 ", " 连接并加尾逗号
    expect(result).toBe('line1, line2, line3, ');
  });

  it('separator 为空或逗号时用 ", " 连接并加尾逗号', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlus',
        inputs: {
          quality_prompt: 'a, b',
          artist_tags: '',
          character_tags: '',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: 'c',
          separator: ',',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    expect(result).toBe('a, b, c, ');
  });

  it('所有字段为空时返回空串', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlus',
        inputs: {
          quality_prompt: '',
          artist_tags: '',
          character_tags: '',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: '',
          separator: ', ',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    expect(result).toBe('');
  });

  it('_raw_ 前缀的 tag 原样保留（不做 @ 归一化）', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlus',
        inputs: {
          quality_prompt: '_raw_:@special, normal_tag',
          artist_tags: '',
          character_tags: '',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: '',
          separator: ', ',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    // separator ", ".trim() === "," 触发特殊分支：用 ", " 连接并加尾逗号
    expect(result).toBe('@special, normal_tag, ');
  });

  it('真实生图 fixture：166.text=["154",0] 解析后包含 artist_tags 和 extra_prompt', () => {
    const result = resolveNodeTextOutput(realGraph, '166');

    // 修复前是 "154,0"
    expect(result).not.toBe('154,0');

    // 包含 artist_tags 的内容
    expect(result).toContain('@eric');
    expect(result).toContain('tianqijiang');

    // 包含 extra_prompt 的 ASCII 部分
    expect(result).toContain('1girl');
    expect(result).toContain('silver hair');
    expect(result).toContain('blue eyes');
    expect(result).toContain('cinematic lighting');
  });

  it('真实生图 fixture：负面 CLIPTextEncode 直接字符串正常返回', () => {
    const result = resolveNodeTextOutput(realGraph, '163');
    expect(result).toContain('worst quality');
    expect(result).toContain('bad anatomy');
    expect(result).not.toBe('163,0');
  });

  it('循环引用不会无限递归', () => {
    const cyclicGraph = {
      '1': {
        class_type: 'CLIPTextEncode',
        inputs: { text: ['2', 0] },
      },
      '2': {
        class_type: 'CLIPTextEncode',
        inputs: { text: ['1', 0] },
      },
    };
    const result = resolveNodeTextOutput(cyclicGraph, '1');
    expect(result).toBe('');
  });

  it('不存在的节点返回空串', () => {
    const result = resolveNodeTextOutput({ '1': { class_type: 'X', inputs: {} } }, '999');
    expect(result).toBe('');
  });

  it('AnimaPromptPlusClipEncode 也走拼接逻辑', () => {
    const graph = {
      '1': {
        class_type: 'AnimaPromptPlusClipEncode',
        inputs: {
          quality_prompt: 'q',
          artist_tags: '@artist',
          character_tags: 'char',
          clothing_tags: '',
          pose_tags: '',
          background_tags: '',
          extra_prompt: 'extra',
          separator: ', ',
        },
      },
    };
    const result = resolveNodeTextOutput(graph, '1');
    // separator ", ".trim() === "," 触发特殊分支：用 ", " 连接并加尾逗号
    expect(result).toBe('q, @artist, char, extra, ');
  });
});
