import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ownedCacheDirectory } from '../src/http/ui.ts';
import { cleanup } from './helpers/daemon.ts';

const roots: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true });
});

describe('development UI dependency cache', () => {
  it('accepts only direct, prefixed children of the resolved boundary', () => {
    const base = resolve(tmpdir(), 'ui', 'node_modules', '.vite');
    const prefix = 'pitchcrew-temporary-';
    expect(ownedCacheDirectory(base, join(base, `${prefix}abc`), prefix)).toBe(true);
    expect(ownedCacheDirectory(base, base, prefix)).toBe(false);
    expect(ownedCacheDirectory(base, join(base, 'deps'), prefix)).toBe(false);
    expect(ownedCacheDirectory(base, join(base, `${prefix}a`, 'nested'), prefix)).toBe(false);
    expect(ownedCacheDirectory(base, join(base, '..', `${prefix}abc`), prefix)).toBe(false);
    expect(ownedCacheDirectory(base, join(base, `${prefix}a`, '..', '..', 'x'), prefix)).toBe(
      false,
    );
    expect(ownedCacheDirectory(base, resolve(tmpdir(), `${prefix}abc`), prefix)).toBe(false);
  });
});
