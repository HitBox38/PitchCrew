import { expect, it } from 'vitest';
import type { DelegationRound, TranscriptItem } from '@pitchcrew/core';
import { interleaveRounds, visibleInlineRounds } from '../inline-rounds.ts';

const thread = 'practice-group';
const round = (id: string, status: string, createdAt: string) =>
  ({ id, threadId: thread, status, createdAt }) as unknown as DelegationRound;
const item = (id: string, createdAt: string) => ({ id, createdAt }) as unknown as TranscriptItem;

const settled = round('settled', 'completed', '2026-01-01T00:00:02.000Z');
const active = round('active', 'running', '2026-01-01T00:00:04.000Z');
const elsewhere = { ...round('other', 'running', '2026-01-01T00:00:04.000Z'), threadId: 'other' };
const snapshot = { delegationRounds: [settled, active, elsewhere] };

it('shows an unsettled round only on the newest page', () => {
  expect(visibleInlineRounds(snapshot, thread, [], true).map(({ id }) => id)).toEqual(['active']);
  expect(visibleInlineRounds(snapshot, thread, [], false)).toEqual([]);
});

it('shows a settled round only on the page that lists it', () => {
  expect(visibleInlineRounds(snapshot, thread, ['settled'], false).map(({ id }) => id)).toEqual([
    'settled',
  ]);
  expect(visibleInlineRounds(snapshot, thread, ['settled'], true).map(({ id }) => id)).toEqual([
    'settled',
    'active',
  ]);
  expect(visibleInlineRounds(snapshot, thread, undefined, true).map(({ id }) => id)).toEqual([
    'active',
  ]);
});

it('interleaves rounds by time without reordering transcript items', () => {
  const items = [item('b', '2026-01-01T00:00:03.000Z'), item('a', '2026-01-01T00:00:01.000Z')];
  const timeline = interleaveRounds(items, [active, settled]);
  expect(
    timeline.map((entry) => (entry.kind === 'round' ? entry.round.id : entry.item.id)),
  ).toEqual(['settled', 'b', 'a', 'active']);
  expect(timeline.flatMap((entry) => (entry.kind === 'entry' ? [entry.index] : []))).toEqual([
    0, 1,
  ]);
});
