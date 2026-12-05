import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunActivity } from '@pitchcrew/core';
import { TraceCollapsible } from '@pitchcrew/design-system/trace';
import { ActivityStep } from '../components/ActivityStep.tsx';
import { ActivityStepDetails } from '../components/ActivityStepDetails.tsx';
import { stepReason } from '../helpers.ts';

vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: { data: undefined }) => unknown) =>
    select({ data: undefined }),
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
  it('keeps thinking text private and offers no copy without a reason', () => {
    const html = details(
      step({ kind: 'reasoning', label: 'Thinking', text: 'PRIVATE_REASONING_MUST_NEVER_RENDER' }),
    );
    expect(html).toContain('Thinking text is kept private.');
    expect(html).not.toContain('PRIVATE_REASONING_MUST_NEVER_RENDER');
    expect(html).not.toContain('Copy reason');
    expect(html).not.toContain('chat-activity-step-target');
  });
});
