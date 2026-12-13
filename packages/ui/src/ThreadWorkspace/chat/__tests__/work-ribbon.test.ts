import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Run } from '@pitchcrew/core';
import { WorkRibbon } from '../WorkRibbon.tsx';

const fixture = vi.hoisted(() => ({
  held: [] as string[],
  data: { runtimes: [], computerApprovals: [] as unknown[], runs: [], userInputs: [] },
}));

vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: typeof fixture) => unknown) => select(fixture),
}));
vi.mock('@/DesktopBrowserHost/presence.ts', () => ({
  useBrowserPresenceField: () => fixture.held,
}));

const render = (fields: Partial<Run> = {}) => {
  const run = {
    id: 'run-a',
    status: 'completed',
    roleId: 'reviewer',
    runtime: 'demo',
    model: 'sample model',
    startedAt: '2026-06-03T16:00:00Z',
    finishedAt: '2026-06-03T16:00:12Z',
    message: '',
    ...fields,
  } as Run;
  return renderToStaticMarkup(
    createElement(WorkRibbon, {
      run,
      name: 'Reviewer',
      replying: false,
    }),
  );
};

beforeEach(() => {
  fixture.held = [];
  fixture.data.computerApprovals = [];
});

it('exposes a focusable run, its actual model and a collapsed work summary', () => {
  const html = render();
  expect(html).toContain('id="run-run-a"');
  expect(html).toContain('Reviewer · sample model');
  expect(html).toContain('Worked for');
  expect(html).toContain('12s');
  expect(html).toMatch(/<strong>Reviewer<\/strong>.*Worked for.*12s/);
  expect(html).toContain('aria-expanded="false"');
});

it('never invents a duration for a run without a credible end time', () => {
  for (const finishedAt of [null, 'unknown', '2026-06-03T15:55:00Z']) {
    const html = render({ finishedAt });
    expect(html).toContain('<strong>Reviewer</strong>');
    expect(html).not.toContain('Worked for');
    expect(html).not.toContain('&lt;1s');
  }
});

it('distinguishes user control of this browser from a different run', () => {
  fixture.held = ['run-b'];
  expect(render({ status: 'running' })).not.toContain('you have control');
  fixture.held = ['run-a'];
  expect(render({ status: 'running' })).toContain('you have control');
});

it('shows the browser approval wait without revealing private navigation parameters', () => {
  fixture.data.computerApprovals = [
    {
      runId: 'run-a',
      status: 'pending',
      action: { kind: 'navigate', url: 'https://example.invalid/apply?private-query' },
      page: { url: 'https://example.invalid/' },
    },
  ];
  const html = render({ status: 'running' });
  expect(html).toContain('Awaiting approval');
  expect(html).not.toContain('private-query');
});
