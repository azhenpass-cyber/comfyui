import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigStore } from '../server/configStore';

describe('ConfigStore', () => {
  it('默认关闭 ComfyUI 调用，避免未确认时误触发生图', () => {
    const filePath = path.join(os.tmpdir(), `bridge-config-${Date.now()}.json`);
    const store = new ConfigStore(filePath);

    const config = store.load();

    expect(config.enableComfyCalls).toBe(false);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  });
});
