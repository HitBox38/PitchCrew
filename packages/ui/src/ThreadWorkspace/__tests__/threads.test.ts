import { expect, it } from 'vitest';
import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { buildThreads, narrowRows, searchRows, shelfFor } from '../threads.ts';
import { askStatus, markRowRead, shelfSummary } from '../sidebar/status.ts';
import { parseSaved, projectOpen } from '../sidebar/state.ts';
import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import { orderPins } from '../sidebar/pin-order.ts';
import { validateHomeSearch } from '@/navigation.ts';
const chat = (id: string, cardId?: string, kind = 'direct') => ({
  id,
  cardId,
  title: id,
  kind,
  participants: ['writer'],
  updatedAt: '2025-03-01',
  archived: false,
});
const data = {
  roles: [],
  runs: [],
  messages: [],
  cards: ['a', 'b'].map((id) => ({
    id,
    company: id,
    title: 'Engineer',
    location: '',
    description: '',
    tags: [],
    state: 'lead',
    updatedAt: '2025-03-02',
  })),
  conversations: [
    chat('standalone'),
    chat('drafting', 'a'),
    chat('crew', 'a', 'agent_dm'),
    chat('followup', 'a'),
    chat('orphan', 'missing'),
    { ...chat('removed'), deletedAt: 'yesterday' },
  ],
} as unknown as Snapshot;
const asks = [
  { threadId: 'followup', key: 'question:1' },
  { cardId: 'a', key: 'packet:2' },
  { key: 'setup:3' },
] as unknown as AttentionItem[];

it('groups by job while preserving orphan conversations, separate requests and empty jobs', () => {
  const rows = buildThreads(data, asks, {});
  expect(rows.map((r) => r.key).sort()).toEqual([
    'chat:orphan',
    'chat:standalone',
    'job:a',
    'job:b',
  ]);
  const job = rows.find((r) => r.key === 'job:a')!;
  expect(job.conversations).toHaveLength(3);
  expect(job.asks).toEqual(asks.slice(0, 2));
  expect(job.preferred?.id).toBe('followup');
  expect(rows.find((r) => r.key === 'job:b')?.preferred).toBeUndefined();
  expect(searchRows(rows, data, 'drafting', [])[0]?.preferred?.id).toBe('drafting');
  expect(searchRows(rows, data, 'unknown', ['crew'])[0]?.preferred?.id).toBe('crew');
});

it('wakes waiting jobs, honors pin order, and never turns a placement into a board action', () => {
  const rows = buildThreads(data, asks, {});
  const job = rows.find((r) => r.key === 'job:a')!;
  const empty = rows.find((r) => r.key === 'job:b')!;
  expect(shelfFor({ ...job, working: true }, undefined, 0)).toBe('Active');
  expect(shelfFor({ ...job, working: true }, 'pinned', 0)).toBe('Pinned');
  expect(shelfFor({ ...empty, working: true }, undefined, 0)).toBe('Working');
  expect(shelfFor(job, 'settled', 0)).toBe('Active');
  expect(shelfFor(job, 5000, 100)).toBe('Active');
  expect(shelfFor(empty, 5000, 100)).toBe('Snoozed');
  expect(shelfFor(empty, 5000, 5001)).toBe('Active');
  expect(shelfFor(empty, 'pinned', 0)).toBe('Pinned');
  expect(shelfFor({ ...empty, pinned: true, settled: true }, 'unpinned', 0)).toBe('Settled');
  expect(orderPins([job, empty], [empty.key, job.key])).toEqual([empty, job]);
  expect(empty.card?.state).toBe('lead');
});

it('gives ranked deep links priority and rejects unrelated or malformed draft parameters', () => {
  expect(validateHomeSearch({ item: 'question:fixture', draft: true, job: 'a' })).toEqual({
    item: 'question:fixture',
  });
  expect(validateHomeSearch({ agent: 'writer', job: '../job' })).toEqual({});
  expect(validateHomeSearch({ draft: 'true', job: 'a', agent: 'writer' })).toEqual({
    draft: true,
    job: 'a',
    agent: 'writer',
  });
});

it('the project link prefers ongoing application work then the most recently active thread', () => {
  const primary = { ...chat('application', 'a', 'application'), createdAt: '2025-03-04' };
  const earlier = { ...chat('first', 'a'), createdAt: '2025-03-01' };
  const latest = { ...chat('last', 'a'), createdAt: '2025-03-02', updatedAt: '2025-03-06' };
  const preferred = (items: unknown[]) =>
    buildThreads({ ...data, conversations: items as Snapshot['conversations'] }, [], {}).find(
      (row) => row.key === 'job:a',
    )?.preferred?.id;
  expect(preferred([latest, primary, earlier])).toBe('application');
  expect(preferred([{ ...primary, archived: true }, latest, earlier])).toBe('last');
  expect(preferred([earlier, latest])).toBe('last');
  expect(
    preferred([
      { ...latest, archived: true },
      { ...earlier, archived: true },
    ]),
  ).toBeUndefined();
});

it('never diverts a fresh job draft into archived or read-only history', () => {
  const conversations = [chat('crew', 'a', 'agent_dm'), { ...chat('old', 'a'), archived: true }];
  const job = buildThreads(
    { ...data, conversations: conversations as Snapshot['conversations'] },
    [],
    {},
  ).find((row) => row.key === 'job:a');
  expect(job?.preferred?.id).toBe('crew');
  expect(job?.messageTarget).toBeUndefined();
});

it('keeps read-only and archived standalone records out of draft recovery', () => {
  const conversations = [
    chat('history', undefined, 'history'),
    { ...chat('archived'), archived: true },
  ] as Snapshot['conversations'];
  const rows = buildThreads({ ...data, conversations }, [], {}).filter((row) => !row.card);
  expect(rows.map((row) => row.preferred?.id).sort()).toEqual(['archived', 'history']);
  expect(rows.every((row) => !row.messageTarget)).toBe(true);
});

it('keeps idle chats on their own shelf until they need the user, work or are moved', () => {
  const rows = buildThreads(data, asks, {});
  const standalone = rows.find((r) => r.key === 'chat:standalone')!;
  expect(shelfFor(standalone, undefined, 0)).toBe('Chats');
  expect(shelfFor({ ...standalone, working: true }, undefined, 0)).toBe('Working');
  expect(shelfFor({ ...standalone, asks: asks.slice(0, 1) }, undefined, 0)).toBe('Active');
  expect(shelfFor(standalone, 'active', 0)).toBe('Active');
  // Dropping a move writes 'unpinned', since no placement at all would bring back a pin.
  expect(shelfFor({ ...standalone, pinned: true }, undefined, 0)).toBe('Pinned');
  expect(shelfFor({ ...standalone, pinned: true }, 'unpinned', 0)).toBe('Chats');
  expect(shelfFor({ ...standalone, settled: true }, undefined, 0)).toBe('Settled');
  expect(
    shelfFor(
      rows.find((r) => r.key === 'job:b')!,
      undefined,
      0,
    ),
  ).toBe('Active');
});

it('narrows to the exact thread that asks or is unread, and opens that thread', () => {
  const rows = buildThreads(data, asks, {});
  const job = rows.find((r) => r.key === 'job:a')!;
  const [asking] = narrowRows([job], 'Needs you');
  expect(asking.threads.map((t) => t.conversation.id)).toEqual(['followup']);
  expect(narrowRows([rows.find((r) => r.key === 'job:b')!], 'Needs you')).toEqual([]);
  expect(narrowRows([job], 'Unread')).toEqual([]);
  const unread = {
    ...job,
    unread: true,
    threads: job.threads.map((t) => ({ ...t, unread: t.conversation.id === 'drafting' })),
  };
  const [read] = narrowRows([unread], 'Unread');
  expect(read.preferred?.id).toBe('drafting');
  expect(read.threads.map((t) => t.conversation.id)).toEqual(['drafting']);
});

it('labels a row by its first ranked ask, counts the rest and keeps rose for failed work', () => {
  const item = (kind: string, tone = 'ochre', stage?: string) =>
    ({ kind, tone, stage }) as unknown as AttentionItem;
  expect(askStatus([item('browser'), item('failure', 'rose')])).toEqual({
    label: 'Approval',
    failed: false,
    more: 1,
    summary: 'Approval, Failed',
  });
  expect(askStatus([item('failure', 'rose')])).toMatchObject({ label: 'Failed', failed: true });
  expect(askStatus([item('packet', 'ochre', 'approve')])?.label).toBe('Approval');
  expect(askStatus([item('question')])?.label).toBe('Question');
  expect(askStatus([item('export')])?.label).toBe('Needs you');
  expect(askStatus([])).toBeUndefined();
  const rows = buildThreads(data, asks, {});
  expect(shelfSummary(rows)).toEqual({ waiting: 1, failed: false, unread: false });
});

it('narrows search results to what still needs the user, and opens the thread that asks', () => {
  const rows = buildThreads(data, asks, {});
  // History matched two threads of the job. Only one asks, so it alone is listed and opened.
  const both = searchRows(rows, data, 'zz-none', ['drafting', 'followup']).find(
    (row) => row.key === 'job:a',
  )!;
  expect(both.preferred?.id).toBe('drafting');
  const [asking] = narrowRows([both], 'Needs you');
  expect(asking.preferred?.id).toBe('followup');
  expect(asking.threads.map((t) => t.conversation.id)).toEqual(['followup']);
  // A search that left the asking thread out keeps the job's own ask and the thread it matched.
  const [job] = narrowRows(searchRows(rows, data, 'drafting', []), 'Needs you');
  expect(job.asks.map((ask) => ask.key)).toEqual(['packet:2']);
  expect(job.threads.map((t) => t.conversation.id)).toEqual(['drafting']);
  expect(job.preferred?.id).toBe('drafting');
  // With only a thread ask, missing the asking thread means the row no longer needs the user.
  const threadOnly = buildThreads(data, asks.slice(0, 1), {});
  expect(narrowRows(searchRows(threadOnly, data, 'drafting', []), 'Needs you')).toEqual([]);
});

it('reads saved sidebar state defensively and lets an opened thread show through a fold', () => {
  expect(
    parseSaved({
      scope: 'Jobs',
      shelves: { Settled: false, Bogus: true, Active: 'yes' },
      projects: {
        'job:a': 'thread-1',
        'job:b': true,
        'job:c': false,
        'job:d': 'not a place!',
        '../escape': true,
      },
    }),
  ).toEqual({
    scope: 'Jobs',
    shelves: { Settled: false },
    projects: { 'job:a': 'thread-1', 'job:b': true },
  });
  expect(parseSaved('nonsense')).toEqual({ scope: 'All', shelves: {}, projects: {} });
  expect(parseSaved({ scope: 'Everything' }).scope).toBe('All');
  // By default a project is open while selected and folded otherwise.
  expect(projectOpen(undefined, true, 't1')).toBe(true);
  expect(projectOpen(undefined, false)).toBe(false);
  expect(projectOpen(true, false)).toBe(true);
  // A fold holds away from the project and at the thread where it was made, after a reload too…
  expect(projectOpen('t1', false)).toBe(false);
  expect(projectOpen('t1', true, 't1')).toBe(false);
  // …while another thread or a new draft of the project shows itself.
  expect(projectOpen('t1', true, 't2')).toBe(true);
  expect(projectOpen('t1', true, 'new')).toBe(true);
});

it('marks every unread thread on a row read, whatever the list currently shows', () => {
  const job = buildThreads(data, asks, {}).find((row) => row.key === 'job:a')!;
  markRowRead({
    ...job,
    threads: job.threads.map((t) => ({ ...t, unread: t.conversation.id !== 'crew' })),
  });
  expect(Object.keys(useChatPreferenceStore.getState().readAt).sort()).toEqual([
    'drafting',
    'followup',
  ]);
});
