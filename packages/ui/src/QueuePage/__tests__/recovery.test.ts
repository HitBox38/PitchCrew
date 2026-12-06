import { beforeEach, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentTask, ChatRequest, Snapshot, WorkQueueView } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';

// Static rendering cannot click, so the buttons hand their handlers to the test by label.
const { clicks, store, nav } = vi.hoisted(() => ({
  clicks: new Map<string, () => void>(),
  store: {
    action: vi.fn(async () => undefined),
    act: vi.fn(),
    working: false,
    setRoleId: vi.fn(),
    pendingJobActions: {} as Record<string, { path: string }[]>,
  },
  nav: { go: vi.fn(), openChat: vi.fn() },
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
vi.mock('@/workspace-navigation.ts', () => ({
  useWorkspaceNavigation: () => nav,
}));

const { useQueueRequest } = await import('../hooks/useQueueRequest.ts');
const { QueueRequestRecovery } = await import('../components/QueueRequestRecovery.tsx');
const { QueueFollowUps } = await import('../components/QueueFollowUps.tsx');
const { QueueNeedsActions } = await import('../components/QueueNeedsActions.tsx');
const { QueueNeedsCard } = await import('../components/QueueNeedsCard.tsx');
const { QueueNeedsRecovery } = await import('../components/QueueNeedsRecovery.tsx');
const { QueuePausedCard } = await import('../components/QueuePausedCard.tsx');

const request = {
  id: 'request',
  threadId: 'job:job',
  content: 'Evaluate fit',
  boardAction: 'fit',
  deliveries: [{ roleId: 'scout', status: 'failed', runId: null, error: 'Runtime stopped.' }],
} as ChatRequest;
const Recovery = (props: { action?: Action; shortcut?: string; armedAt?: number }) =>
  createElement(QueueRequestRecovery, {
    model: useQueueRequest(request, 'job:job', {}, props.action),
    ...props,
  });
const render = (props: Parameters<typeof Recovery>[0] = {}) =>
  renderToStaticMarkup(createElement(Recovery, props));

beforeEach(() => {
  clicks.clear();
  store.action.mockClear();
  store.act.mockClear();
  store.pendingJobActions = {};
  nav.go.mockClear();
});

it('clears the queue card’s effective runtime hold through Retry now and omits it without a hold', () => {
  const data = { cards: [] } as unknown as Snapshot;
  const paused = {
    id: 'job:job',
    title: 'Corvid',
    state: 'paused',
    paused: true,
    pauseKind: 'limit',
    runtimeHold: { runtime: 'codex', roleId: 'writer' },
  } as WorkQueueView;
  const html = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: { queue: paused, kind: 'limit', tone: 'ochre', detail: 'Limit reached' },
      data,
    }),
  );

  expect(html).toContain('Retry now');
  clicks.get('Retry now')!();
  expect(store.act).toHaveBeenCalledWith(
    '/runtimes/codex/limit/clear',
    'POST',
    {},
    'Runtime limit cleared',
  );
  const withoutHold = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue: { ...paused, runtimeHold: undefined },
        kind: 'blocked',
        tone: 'ochre',
        detail: 'Blocked',
      },
      data,
    }),
  );
  expect(withoutHold).not.toContain('Retry now');
});

it('offers Resume queue fallback when a failed or interrupted queue has no stopped request or task', () => {
  const html = renderToStaticMarkup(createElement(QueueNeedsRecovery, { queueId: 'job:job' }));
  expect(html).toContain('Resume queue');
  clicks.get('Resume queue')!();
  expect(store.action).toHaveBeenCalledWith('/queue/job%3Ajob', 'PUT', { action: 'resume' });
});

it('routes Can’t start cards to Crew or Settings from StartBlock.target', () => {
  const data = { cards: [] } as unknown as Snapshot;
  const queue = { id: 'job:job', title: 'Corvid', state: 'ready' } as WorkQueueView;
  const crewHtml = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue,
        kind: 'start',
        tone: 'ochre',
        detail: 'Starts after you resume Scout in Crew.',
        startBlock: {
          kind: 'unavailable',
          title: 'Runtime unavailable',
          until: 'once you choose a supported runtime for Scout in Crew',
          target: 'crew',
          roleId: 'scout',
        },
      },
      data,
    }),
  );
  expect(crewHtml).toContain('Open Crew');
  clicks.get('Open Crew')!();
  expect(nav.go).toHaveBeenCalledWith('crew');

  clicks.clear();
  const settingsHtml = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue,
        kind: 'start',
        tone: 'ochre',
        detail: 'Starts once you install Codex in Settings.',
        startBlock: {
          kind: 'unavailable',
          title: 'Runtime unavailable',
          until: 'once you install Codex in Settings',
          target: 'settings',
          roleId: 'scout',
        },
      },
      data,
    }),
  );
  expect(settingsHtml).toContain('Open Settings');
  clicks.get('Open Settings')!();
  expect(nav.go).toHaveBeenCalledWith('settings');
});

it('offers direct Shortlist and Open job on a lead blocked from drafting', () => {
  const data = { cards: [] } as unknown as Snapshot;
  const queue = {
    id: 'job:lead-1',
    cardId: 'lead-1',
    title: 'Corvid: Engineer',
    state: 'blocked',
    paused: false,
  } as WorkQueueView;
  const html = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue,
        kind: 'blocked',
        tone: 'ochre',
        detail: 'Shortlist this job or request changes before drafting.',
        canShortlist: true,
      },
      data,
    }),
  );
  expect(html).toContain('Shortlist');
  expect(html).toContain('Open job');
  clicks.get('Shortlist')!();
  expect(store.act).toHaveBeenCalledWith(
    '/cards/lead-1/move',
    'POST',
    { state: 'shortlisted' },
    'Shortlisted',
  );
  // Disables Shortlist while the move request is already in flight.
  store.pendingJobActions = { 'lead-1': [{ path: '/cards/lead-1/move' }] };
  const pendingHtml = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue,
        kind: 'blocked',
        tone: 'ochre',
        detail: 'Shortlist this job or request changes before drafting.',
        canShortlist: true,
      },
      data,
    }),
  );
  expect(pendingHtml).toMatch(/disabled=""[^>]*>Shortlist</);

  const briefHtml = renderToStaticMarkup(
    createElement(QueueNeedsActions, {
      entry: {
        queue,
        kind: 'blocked',
        tone: 'ochre',
        detail: 'Extract or prepare this job’s application brief first.',
        briefHold: true,
      },
      data,
    }),
  );
  expect(briefHtml).toContain('Open brief');
});

it('shows Paused note and Resume on a user-paused waiting queue, and Resume when a limit hold cleared', () => {
  const data = { cards: [], roles: [], routines: [], userInputs: [] } as unknown as Snapshot;
  const waitingPaused = {
    id: 'job:wait-1',
    cardId: 'wait-1',
    threadId: 'job:wait-1',
    title: 'Corvid: Engineer',
    state: 'waiting',
    paused: true,
    pauseKind: 'user',
    reason: 'Paused by you.',
    requests: [],
    runs: [],
    tasks: [],
  } as unknown as WorkQueueView;
  const waitingHtml = renderToStaticMarkup(
    createElement(QueueNeedsCard, {
      entry: {
        queue: waitingPaused,
        kind: 'waiting',
        tone: 'ochre',
        detail: 'Which location?',
        answerThreadId: 'job:wait-1',
      },
      data,
    }),
  );
  expect(waitingHtml).toContain('Waiting for your answer · Paused');
  expect(waitingHtml).toContain('Answer');
  expect(waitingHtml).toContain('Resume');
  clicks.get('Resume')!();
  expect(store.action).toHaveBeenCalledWith('/queue/job%3Await-1', 'PUT', { action: 'resume' });

  const waitingFailedHtml = renderToStaticMarkup(
    createElement(QueueNeedsCard, {
      entry: {
        queue: { ...waitingPaused, pauseKind: 'failed' },
        kind: 'waiting',
        tone: 'ochre',
        detail: 'Which location?',
        answerThreadId: 'job:wait-1',
      },
      data,
    }),
  );
  expect(waitingFailedHtml).toContain('Waiting for your answer · Failed');
  expect(waitingFailedHtml).not.toContain('Resume');

  const waitingLimitHtml = renderToStaticMarkup(
    createElement(QueueNeedsCard, {
      entry: {
        queue: {
          ...waitingPaused,
          pauseKind: 'limit',
          runtimeHold: { runtime: 'codex', roleId: 'writer' },
        },
        kind: 'waiting',
        tone: 'ochre',
        detail: 'Which location?',
        answerThreadId: 'job:wait-1',
      },
      data,
    }),
  );
  expect(waitingLimitHtml).toContain('Waiting for your answer · Runtime limit');
  expect(waitingLimitHtml).not.toContain('Resume');

  clicks.clear();
  store.action.mockClear();
  const clearedLimit = {
    id: 'job:limit-1',
    cardId: null,
    threadId: 'thread-1',
    title: 'Offer comparison',
    state: 'paused',
    paused: true,
    pauseKind: 'limit',
    reason: 'Usage limit reached earlier.',
    requests: [],
    runs: [],
    tasks: [],
  } as unknown as WorkQueueView;
  const pausedHtml = renderToStaticMarkup(
    createElement(QueuePausedCard, { queue: clearedLimit, data }),
  );
  expect(pausedHtml).toContain('Usage limit reached earlier.');
  expect(pausedHtml).toContain('Resume');
  clicks.get('Resume')!();
  expect(store.action).toHaveBeenCalledWith('/queue/job%3Alimit-1', 'PUT', { action: 'resume' });
});

it('retries and skips through the host’s action when given, else the workspace’s', async () => {
  render();
  clicks.get('Retry')?.();
  expect(store.action).toHaveBeenCalledWith('/chat-requests/request', 'PUT', { action: 'resume' });
  const host = vi.fn(async () => undefined);
  render({ action: host });
  clicks.get('Skip and continue')?.();
  await vi.waitFor(() => expect(host).toHaveBeenCalledTimes(2));
  expect(host.mock.calls).toEqual([
    ['/chat-requests/request', 'PUT', { action: 'remove' }],
    ['/queue/job%3Ajob', 'PUT', { action: 'resume' }],
  ]);
  expect(store.action).toHaveBeenCalledTimes(1);
});

it('recovers a failed follow-up through the host’s action', () => {
  const task = {
    id: 'task',
    roleId: 'writer',
    content: 'Tighten the fictional summary',
    status: 'failed',
    error: 'Runtime stopped.',
  } as AgentTask;
  const host = vi.fn(async () => undefined);
  const data = { roles: [{ id: 'writer', name: 'Writer' }] } as Snapshot;
  renderToStaticMarkup(
    createElement(QueueFollowUps, { tasks: [task], queueId: 'job:job', data, action: host }),
  );
  clicks.get('Retry follow-up')?.();
  expect(host).toHaveBeenCalledWith('/queue/job%3Ajob', 'PUT', {
    action: 'retry-follow-up',
    taskId: 'task',
  });
  expect(store.action).not.toHaveBeenCalled();
});
