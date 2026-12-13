import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import type { QueueNeedsEntry } from '@/QueuePage/types.ts';
import { BlockedQueue } from '../tools/BlockedQueue.tsx';

vi.mock('../tools/QueueLine.tsx', () => ({
  QueueLine: ({ note, requests }: { note: string; requests: AttentionItem[] }) =>
    [note, ...requests.map((item) => item.key)].join(' / '),
}));

const review = (kind: QueueNeedsEntry['kind'], request: AttentionItem['kind']) =>
  renderToStaticMarkup(
    createElement(BlockedQueue, {
      data: {} as Snapshot,
      entry: {
        kind,
        detail: 'Job on hold',
        queue: { id: 'job:a', paused: true, pauseKind: 'failed' },
      } as QueueNeedsEntry,
      attention: [
        { kind: request, key: 'other-job', queueId: 'job:b' },
        { kind: 'tracking', key: 'another-request', queueId: 'job:a' },
        { kind: request, key: 'exact', queueId: 'job:a' },
      ] as AttentionItem[],
    }),
  );

it.each(['brief', 'verify', 'blocked'] as const)(
  'links only the matching %s request to a blocked queue',
  (kind) => {
    expect(review('blocked', kind)).toBe('Job on hold / exact');
  },
);
it('keeps the pause reason when a failed queue also has an unanswered question', () => {
  expect(review('waiting', 'question')).toBe('Waiting for your answer · Failed / exact');
});

it.each(['failed', 'interrupted'] as const)(
  'shows the reason for a %s step beside its recovery link',
  (kind) => {
    expect(review(kind, 'failure')).toBe(
      (kind === 'failed' ? 'Failed' : 'Interrupted') + ' · Job on hold / exact',
    );
  },
);
