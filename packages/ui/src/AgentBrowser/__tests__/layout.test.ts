import { describe, expect, it } from 'vitest';
import type { Run } from '@pitchcrew/core';
import { shownBrowserRun } from '../layout.ts';

describe('shown run', () => {
  it('keeps the latest run in this conversation after the browser run ends', () => {
    const run = (id: string, startedAt: string, threadId = 'chat') =>
      ({ id, roleId: 'scout', threadId, mode: 'chat', startedAt }) as Run;
    const runs = [
      run('a', '2026-11-08T01:00:00Z'),
      run('b', '2026-11-08T02:00:00Z'),
      run('c', '2026-11-08T03:00:00Z', 'other'),
    ];
    expect(shownBrowserRun(runs, 'scout', 'chat', null)?.id).toBe('b');
    expect(shownBrowserRun(runs, 'scout', 'chat', 'a')?.id).toBe('a');
    expect(shownBrowserRun(runs, 'writer', 'chat', null)).toBeUndefined();
  });
});
