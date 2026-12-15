import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ChatMessage, Run, Snapshot } from '@pitchcrew/core';
import { shareEqual } from '@/lib/share-equal.ts';

vi.mock('@pitchcrew/design-system/message-scroller', () => ({
  MessageScrollerItem: ({ children }: { children?: ReactNode }) =>
    createElement('div', null, children),
  useMessageScroller: () => ({ scrollToMessage: () => {} }),
}));
vi.mock('@/DesktopBrowserHost/presence.ts', () => ({
  useBrowserPresenceField: (field: string) => (field === 'heldRuns' ? [] : undefined),
}));

const { cancelledUnsent, sameEntry, transcriptEntryDerivedReads, transcriptEntryReads } =
  await import('../transcript-entry.ts');
type TranscriptEntryProps = import('../transcript-entry.ts').TranscriptEntryProps;
const { TranscriptEntry } = await import('../components/TranscriptEntry.tsx');

const message: ChatMessage = {
  id: 'm1',
  threadId: 'scout',
  from: 'user',
  to: 'scout',
  content: 'Fictional question',
  cardId: null,
  runId: null,
  createdAt: '2026-11-10T10:00:00.000Z',
};
const run = {
  id: 'r1',
  roleId: 'scout',
  status: 'running',
  message: 'Working…',
  activity: [],
} as unknown as Run;
const data = {
  cards: [],
  conversations: [],
  roles: [{ id: 'scout', name: 'Scout' }],
  chatRequests: [{ id: 'q1', messageId: 'm1', deliveries: [] }],
  runs: [run],
} as unknown as Snapshot;
// The transcript passes stable handlers (useStableHandlers).
const handlers = { onOpenCard: () => {}, answerQuestion: () => {} };
const props = (overrides: Partial<TranscriptEntryProps> = {}): TranscriptEntryProps => ({
  item: { kind: 'message', id: 'm1', createdAt: message.createdAt, message },
  fresh: false,
  day: false,
  continued: false,
  replying: false,
  data,
  streamingIds: new Set(),
  reduced: false,
  name: (id) => id,
  thread: 'scout',
  ...handlers,
  ...overrides,
});

it('skips an entry whose message, request and snapshot parts are unchanged', () => {
  const base = props();
  // A stream update with an unrelated change: the shared data keeps everything else.
  const next = shareEqual(data, { ...structuredClone(data), runs: [] }) as Snapshot;
  expect(sameEntry(base, { ...base, data: next, name: (id) => id })).toBe(true);
  expect(sameEntry(base, { ...base, measure: true })).toBe(false);
  expect(sameEntry(base, { ...base, streamingIds: new Set(['m1']) })).toBe(false);
  const request = { ...data, chatRequests: [{ id: 'q1', messageId: 'm1', deliveries: [{}] }] };
  expect(sameEntry(base, { ...base, data: request as unknown as Snapshot })).toBe(false);
  const roles = { ...data, roles: [{ id: 'scout', name: 'Renamed' }] };
  expect(sameEntry(base, { ...base, data: roles as unknown as Snapshot })).toBe(false);
});

it('renders a changed turn and every question again', () => {
  const turn = props({ item: { kind: 'turn', id: 'turn-r1', createdAt: '', run } });
  expect(
    sameEntry(
      turn,
      props({ item: { kind: 'turn', id: 'turn-r1', createdAt: '', run: { ...run } } }),
    ),
  ).toBe(true);
  expect(
    sameEntry(
      turn,
      props({
        item: { kind: 'turn', id: 'turn-r1', createdAt: '', run: { ...run, status: 'completed' } },
      }),
    ),
  ).toBe(false);
  const question = { ...message, userInput: { id: 'u1', kind: 'question' as const } };
  const asking = props({ item: { kind: 'message', id: 'm1', createdAt: '', message: question } });
  expect(sameEntry(asking, asking)).toBe(false);
});

it('uses the first request saved for a message and tolerates a missing request list', () => {
  const requests = [
    { id: 'q1', messageId: 'm1', deliveries: [{ runId: null, status: 'cancelled' }] },
    { id: 'q2', messageId: 'm1', deliveries: [{ runId: null, status: 'completed' }] },
  ];
  const withRequests = { ...data, chatRequests: requests } as unknown as Snapshot;
  expect(cancelledUnsent(withRequests, message)).toBe(true);
  const without = { ...data, chatRequests: undefined } as unknown as Snapshot;
  expect(cancelledUnsent(without, message)).toBe(false);
});

it('reads only the snapshot parts sameEntry covers while rendering a transcript entry', () => {
  const read = new Set<string>();
  const watchedData = new Proxy(
    {
      ...data,
      skills: [],
      profile: [],
      approvals: [],
      memories: [],
    } as unknown as Snapshot,
    {
      get: (target, key) => {
        if (typeof key === 'string') read.add(key);
        return Reflect.get(target, key);
      },
    },
  );
  const covered = new Set<string>([...transcriptEntryReads, ...transcriptEntryDerivedReads]);
  const agentReply: ChatMessage = {
    ...message,
    id: 'm2',
    from: 'scout',
    to: 'user',
    content: 'Fictional reply',
  };
  for (const item of [
    { kind: 'message' as const, id: 'm1', createdAt: message.createdAt, message },
    { kind: 'message' as const, id: 'm2', createdAt: agentReply.createdAt, message: agentReply },
    { kind: 'turn' as const, id: 'turn-r1', createdAt: '', run },
  ]) {
    renderToStaticMarkup(createElement(TranscriptEntry, props({ item, data: watchedData })));
  }
  expect(read.size).toBeGreaterThan(0);
  expect([...read].filter((key) => !covered.has(key))).toEqual([]);
});
