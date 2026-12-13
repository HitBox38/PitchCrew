import { expect, it } from 'vitest';
import type { ChatMessage, TranscriptItem, Run, Snapshot } from '@pitchcrew/core';
import {
  joinedToRun,
  matchingMessages,
  startsDay,
  visibleEntries,
  withCompletedTurns,
} from '../entries.ts';

const createdAt = '2026-06-03T16:00:00.000Z';
const turn: TranscriptItem = {
  id: 'turn-one',
  kind: 'turn',
  createdAt,
  run: { id: 'one', roleId: 'reviewer' } as Run,
};

const message = (id: string, changes: Partial<ChatMessage> = {}): TranscriptItem => ({
  id,
  kind: 'message',
  createdAt,
  message: {
    id,
    threadId: 'draft',
    runId: 'one',
    cardId: null,
    createdAt,
    from: 'reviewer',
    to: 'user',
    content: 'Learn about Northwind',
    ...changes,
  },
});

it('find cycles only through visible messages, excluding the question currently in the dock', () => {
  const items = [
    turn,
    message('one', { userInput: { kind: 'question', id: 'ask' } }),
    message('two', { userInput: { kind: 'question', id: 'other' } }),
    message('three', { userInput: { kind: 'answer', id: 'ask' } }),
  ];
  expect(matchingMessages(visibleEntries(items, 'ask'), '  NORTHWIND ')).toEqual(['two', 'three']);
  expect(matchingMessages(visibleEntries(items), 'northwind')).toEqual(['one', 'two', 'three']);
  expect(matchingMessages(items, '   ')).toEqual([]);
  expect(matchingMessages(items, '.*')).toEqual([]);
});

it('keeps a run joined to its own reply, preserving other agents’ identity in a shared chat', () => {
  expect(joinedToRun(turn, message('first'))).toBe(true);
  expect(joinedToRun(turn, message('different', { from: 'writer' }))).toBe(false);
  expect(joinedToRun(turn, message('later', { runId: 'another' }))).toBe(false);
  expect(joinedToRun(message('first'), message('later'))).toBe(false);
  expect(joinedToRun(undefined, message('first'))).toBe(false);
});

it('separates local days independently of a job changing status within a conversation', () => {
  expect(startsDay(turn, message('same'))).toBe(false);
  expect(startsDay(turn, { ...message('later'), createdAt: '2026-06-04T16:00:00.000Z' })).toBe(
    true,
  );
});

const data = (fields: Partial<Run> = {}) =>
  ({
    runs: [
      {
        id: 'one',
        roleId: 'reviewer',
        status: 'completed',
        threadId: 'draft',
        startedAt: '2026-06-03T15:59:43Z',
        finishedAt: createdAt,
        ...fields,
      },
    ],
  }) as Snapshot;

it('adds an exact step-free run beside its reply only once without changing the history page', () => {
  const items = [message('first'), message('second')];
  expect(withCompletedTurns(items, data()).map((item) => item.id)).toEqual([
    'turn-one',
    'first',
    'second',
  ]);
  expect(items).toHaveLength(2);
  const complete = [turn, ...items];
  expect(withCompletedTurns(complete, data())).toBe(complete);
});

it('does not infer work from unrelated runs, notifications or incomplete timing', () => {
  const items = [message('first')];
  expect(withCompletedTurns(items, data({ threadId: 'other' }))).toBe(items);
  expect(withCompletedTurns(items, data({ roleId: 'another' }))).toBe(items);
  expect(withCompletedTurns(items, data({ reviewSeatReservation: true }))).toBe(items);
  expect(withCompletedTurns(items, data({ finishedAt: null }))).toBe(items);
  const notifications = [message('job', { notification: 'attention' })];
  expect(withCompletedTurns(notifications, data())).toBe(notifications);
});
