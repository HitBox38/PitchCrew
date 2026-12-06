import { expect, it } from 'vitest';
import type { BoardEvent, Snapshot } from '@pitchcrew/core';
import { activityContext, filterEvents } from '../history.ts';

const event = (patch: Partial<BoardEvent>) =>
  ({
    id: 1,
    version: 32,
    kind: 'run',
    entityId: 'run-1',
    actor: 'writer',
    message: 'Fictional message',
    data: {},
    createdAt: '2030-01-10T12:00:00.000Z',
    ...patch,
  }) as BoardEvent;

it('filters by text, actor or type label and by kind', () => {
  const events = [event({ message: 'Drafted packet' }), event({ kind: 'card', message: 'Moved' })];
  expect(filterEvents(events, 'draft', 'all')).toHaveLength(1);
  expect(filterEvents(events, 'jobs', 'all')).toHaveLength(1);
  expect(filterEvents(events, '', 'card')).toHaveLength(1);
});

it('links an event to its run, conversation, job or page only when it still exists', () => {
  const data = {
    cards: [{ id: 'card-1', company: 'Fictional Co' }],
    conversations: [{ id: 'thread-1', title: 'Fictional chat' }],
  } as unknown as Snapshot;
  expect(activityContext(event({ data: { threadId: 'thread-1' } as never }), data)).toEqual({
    type: 'chat',
    thread: 'thread-1',
    run: 'run-1',
    label: 'Open run',
  });
  expect(
    activityContext(event({ kind: 'message', data: { threadId: 'thread-1' } as never }), data),
  ).toMatchObject({ type: 'chat', thread: 'thread-1', label: 'Fictional chat' });
  expect(activityContext(event({ kind: 'card', entityId: 'card-1' }), data)).toEqual({
    type: 'job',
    cardId: 'card-1',
    label: 'Fictional Co',
  });
  expect(activityContext(event({ kind: 'routine' }), data)).toMatchObject({ to: '/routines' });
  expect(activityContext(event({ kind: 'card', entityId: 'gone' }), data)).toBeNull();
  // A request the user decides opens Decisions; one the server allowed on its own was never a
  // decision, so it opens its job, or nothing when it had none.
  const browser = (data: object) =>
    event({ kind: 'computer_approval', entityId: 'approval-1', data: data as never });
  expect(activityContext(browser({ cardId: 'card-1' }), data)).toMatchObject({ to: '/inbox' });
  expect(activityContext(browser({ cardId: 'card-1', automatic: true }), data)).toEqual({
    type: 'job',
    cardId: 'card-1',
    label: 'Fictional Co',
  });
  expect(activityContext(browser({ cardId: null, automatic: true }), data)).toBeNull();
});
