import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval, Card, Run, Snapshot } from '@pitchcrew/core';
import { shareEqual } from '@/lib/share-equal.ts';

const store = vi.hoisted(() => ({ data: null as unknown, pendingJobActions: {} }));
vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: typeof store) => unknown) => select(store),
}));

const { ClayJobCard } = await import('../components/ClayJobCard.tsx');
const { boardJobReads, sameBoardJob } = await import('../board-job.ts');
const { noSignal } = await import('../signals.ts');

const job = {
  id: 'job',
  company: 'Acme (fictional)',
  title: 'Engineer',
  state: 'in_review',
  fit: 70,
  location: 'Remote',
  owner: null,
  updatedAt: '2026-11-01T00:00:00.000Z',
} as unknown as Card;
const run = { id: 'r', roleId: 'reviewer', cardId: 'job', status: 'running', activity: [] };
const data = {
  cards: [job],
  roles: [{ id: 'reviewer', name: 'Reviewer', enabled: true, workflowSeat: 'reviewer' }],
  approvals: [] as Approval[],
  runs: [] as Run[],
  messages: [{ id: 'm1', content: 'Fictional' }],
  queue: { queues: [] },
} as unknown as Snapshot;
const onOpen = () => {};
const props = { card: job, signal: noSignal, data, working: false, dragging: false, onOpen };

it('skips a board card when only chat or other jobs changed', () => {
  const streamed = shareEqual(data, {
    ...structuredClone(data),
    messages: [{ id: 'm2', content: 'Fictional reply' }],
  }) as Snapshot;
  expect(sameBoardJob(props, { ...props, data: streamed })).toBe(true);
  const elsewhere = { ...data, runs: [{ ...run, cardId: 'other' }] } as unknown as Snapshot;
  expect(sameBoardJob(props, { ...props, data: elsewhere })).toBe(true);
});

it('renders a board card again when anything it shows changed', () => {
  const working = { ...data, runs: [run] } as unknown as Snapshot;
  expect(sameBoardJob(props, { ...props, data: working })).toBe(false);
  const renamed = { ...data, roles: [{ ...data.roles[0], name: 'Critic' }] } as Snapshot;
  expect(sameBoardJob(props, { ...props, data: renamed })).toBe(false);
  const approvals = { ...data, approvals: [{ id: 'a', cardId: 'job' }] } as unknown as Snapshot;
  expect(sameBoardJob(props, { ...props, data: approvals })).toBe(false);
  expect(sameBoardJob(props, { ...props, card: { ...job, fit: 80 } })).toBe(false);
  expect(sameBoardJob(props, { ...props, signal: { run: run as unknown as Run } })).toBe(false);
  expect(sameBoardJob(props, { ...props, working: true })).toBe(false);
  expect(sameBoardJob(props, { ...props, dragging: true })).toBe(false);
  expect(sameBoardJob(props, { ...props, onOpen: () => {} })).toBe(false);
});

it('reads only the snapshot parts the comparison covers while rendering a card', () => {
  const read = new Set<string>();
  const watched = new Proxy(data, {
    get: (target, key) => {
      if (typeof key === 'string') read.add(key);
      return Reflect.get(target, key);
    },
  });
  store.data = data;
  const decision = {
    id: 'q',
    kind: 'question' as const,
    cardId: 'job',
    roleId: 'reviewer',
    threadId: 't',
    detail: 'Fictional question',
    createdAt: '2026-11-02T00:00:00.000Z',
  };
  const signals = [noSignal, { run: run as unknown as Run }, { decision }];
  for (const card of [job, { ...job, state: 'agreed' }, { ...job, state: 'lead' }] as Card[])
    for (const signal of signals)
      renderToStaticMarkup(createElement(ClayJobCard, { card, signal, data: watched, onOpen }));
  expect(read.size).toBeGreaterThan(0);
  expect([...read].filter((key) => !(boardJobReads as readonly string[]).includes(key))).toEqual(
    [],
  );
});
