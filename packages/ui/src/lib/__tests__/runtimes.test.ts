import type { RuntimeInfo } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import {
  isolationBlocker,
  resolveRuntime,
  runtimeUsable,
  seatIsolationWarning,
} from '../runtimes.ts';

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

describe('application isolation messages', () => {
  const isolated = { ...codex, applicationIsolation: true };
  const grok: RuntimeInfo = { ...codex, id: 'grok' };

  it('shows an upgrade path for an old review runtime and clears it when rechecked', () => {
    const current: RuntimeInfo = { ...isolated, id: 'antigravity-cli', version: '1.5.30' };
    const previous = {
      ...current,
      version: '1.5.29',
      applicationIsolation: false,
      applicationIsolationProblem:
        'Update Antigravity CLI to 1.5.30 or newer for isolated application work.',
    };
    const role = { name: 'Reviewer', runtime: current.id };
    expect(seatIsolationWarning([previous], 'reviewer', current.id)).toContain(
      'packet reviews won’t start. Update Antigravity CLI to 1.5.30',
    );
    expect(isolationBlocker([previous], role)).toContain('Update Antigravity CLI');
    expect(seatIsolationWarning([previous], 'chat', current.id)).toBeNull();
    expect(seatIsolationWarning([current], 'reviewer', current.id)).toBeNull();
    expect(isolationBlocker([current], role)).toBeNull();
  });

  it('names the agent and the runtime that block application work', () => {
    expect(isolationBlocker([isolated, grok], { name: 'Reviewer', runtime: 'grok' })).toBe(
      'Reviewer runs on Grok Build, which can’t isolate application work. Choose an isolated runtime for Reviewer in Crew.',
    );
    expect(isolationBlocker([isolated, grok], { name: 'Reviewer', runtime: 'codex' })).toBeNull();
  });

  it('warns only when an application seat uses a runtime without isolation', () => {
    expect(seatIsolationWarning([isolated, grok], 'reviewer', 'grok')).toBe(
      'Grok Build can’t isolate application work, so this agent’s packet reviews won’t start. Choose Codex for this seat.',
    );
    expect(seatIsolationWarning([isolated, grok], 'scout', 'grok')).toContain(
      'fit checks and brief extraction',
    );
    const claude = { ...isolated, id: 'claude-code' as const };
    expect(seatIsolationWarning([isolated, claude, grok], 'writer', 'grok')).toContain(
      'Choose Codex or Claude Code for this seat.',
    );
    expect(
      seatIsolationWarning([{ ...isolated, available: false }, grok], 'writer', 'grok'),
    ).toContain('Install a runtime that isolates application work in Settings.');
    expect(seatIsolationWarning([isolated, grok], 'chat', 'grok')).toBeNull();
    expect(seatIsolationWarning([isolated, grok], 'writer', 'codex')).toBeNull();
  });
});
