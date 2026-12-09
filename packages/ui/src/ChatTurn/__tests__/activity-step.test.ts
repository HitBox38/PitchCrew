import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Run, RunActivity } from '@pitchcrew/core';
import { TraceCollapsible } from '@pitchcrew/design-system/trace';
import { ActivityStep } from '../components/ActivityStep.tsx';
import { ActivityStepDetails } from '../components/ActivityStepDetails.tsx';
import { TurnActivity } from '../components/TurnActivity.tsx';
import { liveTurnPhase, stepReason, turnStatus } from '../helpers.ts';

vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: { data: undefined }) => unknown) =>
    select({ data: undefined }),
}));
vi.mock('@/DesktopBrowserHost/presence.ts', () => ({
  useBrowserPresenceField: () => [],
}));

const at = '2026-11-06T16:00:00.000Z';
const step = (fields: Partial<RunActivity>): RunActivity => ({
  id: 'step',
  kind: 'tool',
  label: 'Ran command',
  status: 'completed',
  startedAt: at,
  finishedAt: at,
  ...fields,
});
const render = (entry: RunActivity, waiting = false) =>
  renderToStaticMarkup(createElement(ActivityStep, { entry, waiting }));
const details = (entry: RunActivity, reason?: string) =>
  renderToStaticMarkup(
    createElement(
      TraceCollapsible,
      { open: true, onOpenChange: () => {} },
      createElement(ActivityStepDetails, { entry, reason }),
    ),
  );
const reason = 'Exit code 1: 3 of 120 tests failed in packages/ui';

describe('step rows', () => {
  it('says why a failed step failed in plain text below its button, linked as its description', () => {
    const html = render(step({ status: 'failed', label: 'Command failed', error: reason }));
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    const line = `<p id="${id}" class="chat-activity-step-reason" dir="auto" title="${reason}">${reason}</p>`;
    expect(html).toContain(line);
    // Outside the button, so the reason shows in the collapsed turn and the name stays short.
    expect(html.indexOf('</button>')).toBeLessThan(html.indexOf(line));
    expect(html).not.toContain('role="alert"');
  });

  it('never gives a reason line to a waiting, declined or paused step', () => {
    const failed = step({ status: 'failed', error: reason });
    const quiet = [
      render(failed, true),
      render(step({ label: 'You declined to click “Apply”', error: 'You declined the request.' })),
      render(
        step({
          status: 'interrupted',
          label: 'Paused while you had control',
          error: 'The call paused while you had control.',
        }),
      ),
      render(step({ status: 'failed' })),
    ];
    for (const html of quiet) {
      expect(html).not.toContain('chat-activity-step-reason');
      expect(html).not.toContain('aria-describedby');
    }
    expect(stepReason(failed, false)).toBe(reason);
    expect(stepReason(failed, true)).toBeUndefined();
  });
});

describe('step details', () => {
  it('offers no copy without a reason and does not repeat thinking text in the details', () => {
    const html = details(
      step({ kind: 'reasoning', label: 'Thinking', text: 'PRIVATE_REASONING_MUST_NEVER_RENDER' }),
    );
    expect(html).not.toContain('Thinking text is kept private.');
    expect(html).not.toContain('PRIVATE_REASONING_MUST_NEVER_RENDER');
    expect(html).not.toContain('Copy reason');
    expect(html).not.toContain('chat-activity-step-target');
  });
});

describe('thinking text', () => {
  it('renders thinking as plain text, so a URL is not a link', () => {
    const text = 'See https://example.com/secret\nnext line';
    const html = render(step({ kind: 'reasoning', label: 'Thinking', text }));
    expect(html).toContain(`<p class="chat-activity-thinking" dir="auto">${text}</p>`);
    expect(html).not.toContain('<a');
    expect(html).not.toContain('Copy');
  });

  it('omits the thinking body when the step has no text', () => {
    const html = render(step({ kind: 'reasoning', label: 'Thinking' }));
    expect(html).not.toContain('chat-activity-thinking');
  });
});

describe('live turn activity', () => {
  const run = (fields: Partial<Run>): Run => ({
    id: 'run-live',
    cardId: null,
    roleId: 'scout',
    runtime: 'codex',
    status: 'running',
    message: 'Thinking…',
    startedAt: at,
    finishedAt: null,
    activity: [step({ id: 'first', label: 'Read profile', status: 'completed' })],
    ...fields,
  });

  it('opens live turns by default, shows the live phase in the trigger, and settles collapsed', () => {
    const liveHtml = renderToStaticMarkup(createElement(TurnActivity, { run: run({}) }));
    expect(liveHtml).toContain('aria-expanded="true"');
    expect(liveHtml).toContain('Read profile');
    expect(liveHtml).toContain('Thinking');

    const replyingHtml = renderToStaticMarkup(
      createElement(TurnActivity, { run: run({}), replying: true }),
    );
    expect(replyingHtml).toContain('Replying');

    const settledHtml = renderToStaticMarkup(
      createElement(TurnActivity, {
        run: run({ status: 'completed', finishedAt: at }),
      }),
    );
    expect(settledHtml).toContain('aria-expanded="false"');
    expect(settledHtml).toContain('Worked');
  });

  it('filters static startup messages while keeping real startup phases', () => {
    expect(
      liveTurnPhase(
        run({
          activity: [step({ id: 'active', label: 'Reading profile', status: 'running' })],
        }),
        false,
      ),
    ).toBeNull();
    expect(liveTurnPhase(run({ message: 'Agent started. Preparing a reply…' }), false)).toBe(
      'Working…',
    );
    expect(liveTurnPhase(run({ message: 'Starting runtime…' }), false)).toBe('Starting runtime…');
    expect(
      turnStatus(run({ activity: undefined, message: 'Agent started. Preparing a reply…' }), false)
        .status,
    ).toBe('Working…');
    expect(
      turnStatus(run({ activity: undefined, message: 'Preparing context…' }), false).status,
    ).toBe('Preparing context…');
  });
});
