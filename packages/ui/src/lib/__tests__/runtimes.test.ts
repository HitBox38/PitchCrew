import type { RuntimeInfo } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { resolveRuntime, runtimeUsable } from '../runtimes.ts';

const codex: RuntimeInfo = {
  id: 'codex',
  available: true,
  version: 'Fixture',
  detail: 'Installed fixture runtime',
  models: [{ value: 'fixture-model', label: 'Fixture model' }],
  modelSource: 'runtime',
  modelDetail: 'Fixture catalog',
};

describe('stored role runtime resolution', () => {
  it('keeps a retained Demo role unavailable when production omits its runtime', () => {
    const runtime = resolveRuntime([codex], 'demo');
    expect(runtime).toMatchObject({
      id: 'demo',
      available: false,
      models: [],
      modelSource: 'none',
    });
    expect(runtime.modelDetail).toContain('Choose a real runtime');
  });
});

describe('runtime readiness for new work', () => {
  it('treats a runtime being checked as usable and a checked missing one as unavailable', () => {
    const missing = { ...codex, available: false };
    expect(runtimeUsable([codex], 'codex')).toBe(true);
    expect(runtimeUsable([missing], 'codex')).toBe(false);
    expect(runtimeUsable([{ ...missing, checking: true }], 'codex')).toBe(true);
    expect(runtimeUsable([codex], 'claude-code')).toBe(false);
  });
});
