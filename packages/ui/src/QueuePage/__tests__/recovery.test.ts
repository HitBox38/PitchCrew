import { beforeEach, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentTask, ChatRequest, Snapshot, WorkQueueView } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';

// Static rendering cannot click, so the buttons hand their handlers to the test by label.
const { clicks, store } = vi.hoisted(() => ({
  clicks: new Map<string, () => void>(),
  store: { action: vi.fn(async () => undefined), act: vi.fn(), working: false },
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
vi.mock('@/workspace-navigation.ts', () => ({ useWorkspaceNavigation: () => ({}) }));

const { useQueueRequest } = await import('../hooks/useQueueRequest.ts');
const { QueueRequestRecovery } = await import('../components/QueueRequestRecovery.tsx');
const { QueueFollowUps } = await import('../components/QueueFollowUps.tsx');
const { QueueCardHeading } = await import('../components/QueueCardHeading.tsx');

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
});

it('clears the queue card’s effective runtime hold through the existing Retry now action', () => {
  const data = { cards: [] } as unknown as Snapshot;
  const paused = {
    id: 'job:job',
    title: 'Corvid',
    state: 'paused',
    paused: true,
    pauseKind: 'limit',
    runtimeHold: { runtime: 'codex', roleId: 'writer' },
  } as WorkQueueView;
  const renderHeading = (queue: WorkQueueView) =>
    renderToStaticMarkup(createElement(QueueCardHeading, { queue, data, moves: {} }));

  expect(renderHeading(paused)).toContain('Retry now');
  clicks.get('Retry now')!();
  expect(store.act).toHaveBeenCalledWith(
    '/runtimes/codex/limit/clear',
    'POST',
    {},
    'Runtime limit cleared',
  );
  expect(renderHeading({ ...paused, pauseKind: 'user', runtimeHold: undefined })).not.toContain(
    'Retry now',
  );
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
