import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImageCache } from '../server/imageCache';

let dir: string;
let cache: ImageCache;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imgcache-'));
  cache = new ImageCache(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function writeImage(name: string) {
  fs.writeFileSync(path.join(dir, name), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
}

describe('ImageCache.peek', () => {
  it('finds a recorded image the same way lookup does', () => {
    writeImage('a.png');
    cache.record('1girl, solo', undefined, undefined, 'a.png');
    expect(cache.peek('1girl, solo')).toBe('a.png');
    expect(cache.lookup('1girl, solo')).toBe('a.png');
  });

  it('is case- and whitespace-insensitive like lookup', () => {
    writeImage('a.png');
    cache.record('1girl, Solo', undefined, undefined, 'a.png');
    expect(cache.peek('  1GIRL, solo  ')).toBe('a.png');
  });

  it('returns null for an unknown prompt', () => {
    expect(cache.peek('never generated')).toBeNull();
  });

  it('returns null when the file is gone', () => {
    writeImage('gone.png');
    cache.record('p', undefined, undefined, 'gone.png');
    fs.unlinkSync(path.join(dir, 'gone.png'));
    expect(cache.peek('p')).toBeNull();
  });

  it('does NOT prune the entry when the file is missing', () => {
    // This is the whole point of peek(): /api/tavo/lookup can be polled, and a
    // read-only probe must not mutate the cache. lookup() deletes the entry;
    // peek() must leave it alone so restoring the file makes it work again.
    writeImage('temp.png');
    cache.record('p', undefined, undefined, 'temp.png');
    const filePath = path.join(dir, 'temp.png');

    fs.unlinkSync(filePath);
    expect(cache.peek('p')).toBeNull();
    expect(cache.stats().count).toBe(1);      // entry survived

    writeImage('temp.png');                    // file restored
    expect(cache.peek('p')).toBe('temp.png');  // works again
  });

  it('lookup() by contrast prunes the entry, which peek must avoid', () => {
    writeImage('temp.png');
    cache.record('p', undefined, undefined, 'temp.png');
    fs.unlinkSync(path.join(dir, 'temp.png'));

    expect(cache.lookup('p')).toBeNull();
    expect(cache.stats().count).toBe(0);       // lookup dropped it

    writeImage('temp.png');
    expect(cache.lookup('p')).toBeNull();      // and it stays lost
  });

  it('shares the key space with the plugin path (no size supplied)', () => {
    // The plugin no longer sends width/height, so both writer and reader use the
    // 0x0 size key. Verify a record made without sizes is found without sizes.
    writeImage('n.png');
    cache.record('sized prompt', undefined, undefined, 'n.png');
    expect(cache.peek('sized prompt')).toBe('n.png');
  });
});
