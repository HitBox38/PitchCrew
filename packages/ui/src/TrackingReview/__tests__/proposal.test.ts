import { beforeEach, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Card, TrackingSignal } from '@pitchcrew/core';

// Static rendering cannot click, so the buttons hand their handlers to the test by label.
const { clicks, store } = vi.hoisted(() => ({
  clicks: new Map<string, () => void>(),
  store: { action: vi.fn(async () => undefined), working: false },
}));
vi.mock('@pitchcrew/design-system/button', async () => {
  const { createElement: h } = await import('react');
  return {
    Button: ({ children, onClick, ...props }: { children?: ReactNode; onClick?: () => void }) => {
      const label = [children].flat().find((child) => typeof child === 'string');
      if (typeof label === 'string' && onClick) clicks.set(label, onClick);
      return h('button', props, children);
    },
  };
});
vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: typeof store) => unknown) => select(store),
}));

const { TrackingProposal } = await import('../components/TrackingProposal.tsx');

const card = {
  id: 'job',
  company: 'Bluefin',
  title: 'Platform Engineer',
  state: 'submitted',
  url: 'https://jobs.example/bluefin',
  updatedAt: '2026-11-18T08:00:00.000Z',
} as Card;
const signal = {
  id: 'signal',
  company: 'Bluefin',
  title: 'Platform Engineer',
  state: 'screening',
  from: 'Fictional Recruiter <recruiting@example.com>',
  subject: 'Next steps',
  quote: 'We would like to schedule a first call.',
  sourceText: 'We would like to schedule a first call.',
  sourceTruncated: false,
  effectiveAt: '2026-11-18T07:00:00.000Z',
  candidateIds: ['job'],
  reason: 'The email invites the candidate to a screening call.',
} as TrackingSignal;
const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(TrackingProposal, { signal, cards: [card], ...props }));

beforeEach(() => {
  clicks.clear();
  store.action.mockClear();
});

it('sends the same decisions through the workspace action or a host’s own', () => {
  render();
  clicks.get('Apply update')?.();
  expect(store.action).toHaveBeenCalledWith(
    '/tracking/evidence/signal/decision',
    'POST',
    { approved: true, cardId: 'job', cardUpdatedAt: '2026-11-18T08:00:00.000Z' },
    'Tracking update applied',
  );
  const host = vi.fn(async () => undefined);
  render({ action: host, headless: true });
  clicks.get('Reject')?.();
  clicks.get('Refresh comparison')?.();
  expect(host.mock.calls).toEqual([
    ['/tracking/evidence/signal/decision', 'POST', { approved: false }, 'Tracking update rejected'],
    ['/tracking/evidence/signal/refresh', 'POST', {}, 'Application comparison refreshed'],
  ]);
  expect(store.action).toHaveBeenCalledTimes(1);
});

it('marks Apply update as the glaze only for a host scope, and waits for an application', () => {
  expect(render()).not.toContain('aria-keyshortcuts');
  const desk = render({ shortcut: '.needs-row[data-open]', armedAt: 1 });
  expect(desk).toContain('aria-keyshortcuts');
  expect(desk).toContain('data-slot="kbd"');
  const uncertain = render({ signal: { ...signal, candidateIds: [] } });
  expect(uncertain).toMatch(/<button[^>]*disabled=""[^>]*>Apply update/);
});
