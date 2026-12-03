import type { Board } from '@pitchcrew/board';
import type { Card, ChatMessage } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readDataVersion } from '../src/crew/board-cursor.ts';
import { workspaceCards } from '../src/crew/workspace-projection.ts';
import { cachedWorkspaceCards, cachedWorkspaceMessages } from '../src/crew/workspace-sections.ts';
import { closeCrewContexts, crewContext } from './helpers/workspace-stream.ts';

vi.mock('../src/crew/board-cursor.ts', async (original) => {
  const actual = await original<typeof import('../src/crew/board-cursor.ts')>();
  return { ...actual, readDataVersion: vi.fn(actual.readDataVersion) };
});
afterEach(closeCrewContexts);

it('labels a cached section with the data_version of the read that served it', async () => {
  const context = await crewContext('pitchcrew-section-version-');
  const id = randomUUID();
  context.board.record(
    'message',
    {
      id,
      threadId: 'scout',
      from: 'scout',
      to: 'user',
      content: 'Fictional reply',
      cardId: null,
      runId: null,
      createdAt: new Date().toISOString(),
    } satisfies ChatMessage,
    'scout',
    'Fixture',
  );
  cachedWorkspaceMessages(context.board);
  const actual = await vi.importActual<typeof import('../src/crew/board-cursor.ts')>(
    '../src/crew/board-cursor.ts',
  );
  const other = new Database(join(context.directory, 'pitchcrew.db'));
  try {
    // Another connection edits the projection, without an event, just after the version is read.
    vi.mocked(readDataVersion).mockImplementationOnce((db) => {
      const version = actual.readDataVersion(db);
      other
        .prepare(
          "UPDATE entities SET json = json_set(json,'$.content','Fictional edit') WHERE kind='message' AND id=?",
        )
        .run(id);
      return version;
    });
    const first = cachedWorkspaceMessages(context.board);
    const second = cachedWorkspaceMessages(context.board);
    expect(JSON.stringify(second.messages)).toContain('Fictional edit');
    // Whatever the first read served, its label must differ from that of the changed previews.
    if (JSON.stringify(first.messages) !== JSON.stringify(second.messages))
      expect(first.messageHistory!.revision).not.toBe(second.messageHistory!.revision);
  } finally {
    other.close();
  }
});

const job = (board: Board, title: string) =>
  board.createCard({
    company: 'Fictional',
    title,
    description: 'Fictional posting '.repeat(20),
    sourceHtml: '<p>Fictional markup</p>',
    location: 'Remote',
    url: '',
    salary: '',
    tags: [],
  });
const retitle = (board: Board, id: string, title: string) =>
  board.record('card', { ...board.get<Card>('card', id), title }, 'user', 'Fixture');
const expectFullRead = (board: Board) => {
  for (const defer of [false, true])
    expect(cachedWorkspaceCards(board, defer)).toEqual(workspaceCards(board, defer));
};

it('reads again only the jobs a job write changed and keeps every other job object', async () => {
  const { board } = await crewContext('pitchcrew-section-jobs-');
  const [first, second, third] = ['One', 'Two', 'Three'].map((title) => job(board, title));
  const before = cachedWorkspaceCards(board, true);
  retitle(board, second!.id, 'Two, retitled');
  const after = cachedWorkspaceCards(board, true);
  expect(after).not.toBe(before);
  expect(after.map((card) => card.id)).toEqual([first!.id, second!.id, third!.id]);
  // A full read would build new objects; the patch keeps the unchanged ones for the delta.
  expect(after[0]).toBe(before[0]);
  expect(after[2]).toBe(before[2]);
  expect(after[1]).toMatchObject({ title: 'Two, retitled', description: '' });
  expect(after[1]).not.toHaveProperty('sourceHtml');
  expect(Object.isFrozen(after) && Object.isFrozen(after[1])).toBe(true);
  expectFullRead(board);
});

it('patches several job events at once, including a job recorded again after deletion', async () => {
  const { board } = await crewContext('pitchcrew-section-job-events-');
  const [first, second, third] = ['One', 'Two', 'Three'].map((title) => job(board, title));
  expectFullRead(board);
  retitle(board, first!.id, 'One, again');
  retitle(board, first!.id, 'One, a third time');
  const deleted = board.get<Card>('card', second!.id);
  board.record('card', { ...deleted, deletedAt: new Date().toISOString() }, 'user', 'Fixture');
  job(board, 'Four');
  // Recorded again, its projection row is new, so it now sorts after Four.
  board.record('card', { ...deleted, title: 'Two, restored' }, 'user', 'Fixture');
  board.record(
    'card',
    { ...board.get<Card>('card', third!.id), deletedAt: 'now' },
    'user',
    'Fixture',
  );
  expectFullRead(board);
  expect(cachedWorkspaceCards(board).map((card) => card.title)).toEqual([
    'One, a third time',
    'Four',
    'Two, restored',
  ]);
});

it('reads every job again after a long run of other events', async () => {
  const { board } = await crewContext('pitchcrew-section-job-gap-');
  const [first] = ['One', 'Two'].map((title) => job(board, title));
  const before = cachedWorkspaceCards(board);
  for (let index = 0; index < 300; index++)
    board.record(
      'message',
      {
        id: randomUUID(),
        threadId: 'scout',
        from: 'scout',
        to: 'user',
        content: `Fictional ${index}`,
        cardId: null,
        runId: null,
        createdAt: new Date().toISOString(),
      } satisfies ChatMessage,
      'scout',
      'Fixture',
    );
  retitle(board, first!.id, 'One, retitled');
  const after = cachedWorkspaceCards(board);
  expect(after[1]).not.toBe(before[1]);
  expectFullRead(board);
});
