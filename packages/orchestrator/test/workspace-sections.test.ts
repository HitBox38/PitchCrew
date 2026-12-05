import type { Card, ChatMessage, Conversation } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { workspaceMessages, type Board } from '@pitchcrew/board';
import { readDataVersion } from '../src/crew/board-cursor.ts';
import { createConversation } from '../src/crew/conversations.ts';
import { deleteConversation } from '../src/crew/delete-conversation.ts';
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

const save = (board: Board, item: ChatMessage) =>
  board.record('message', item, item.from, 'Fixture');
/** The cached sections without the live revision, and the same from a full rebuild. */
const served = (board: Board) => {
  const { messages, notificationMessages, messageHistory } = cachedWorkspaceMessages(board);
  return { messages, notificationMessages, threads: messageHistory!.threads };
};
const rebuilt = (board: Board) => {
  const { messages, notificationMessages, messageHistory } = workspaceMessages(board);
  return { messages, notificationMessages, threads: messageHistory!.threads };
};
type Context = Awaited<ReturnType<typeof crewContext>>;
/** Sends a message the way chat and crew presses do, which also records conversation activity. */
const post = (context: Context, threadId: string, from: string, content: string) =>
  context.addMessage(threadId, from, from === 'user' ? 'writer' : 'user', content, null, null);
const messagesSetup = async () => {
  const context = await crewContext('pitchcrew-message-patch-');
  // A group led by Writer: Writer's replies notify, and a lead change can change that.
  const other = createConversation(context, {
    title: 'Fictional side thread',
    participants: ['writer', 'scout'],
  });
  post(context, 'scout', 'scout', 'Fictional scout reply');
  const reply = post(context, other.id, 'writer', 'Fictional writer reply');
  return { context, board: context.board, other, reply };
};

it('patches an appended user message into its own thread row and keeps every other row', async () => {
  const { context, board, other } = await messagesSetup();
  const before = served(board);
  // The thread is a saved conversation, so the message also records conversation activity.
  post(context, other.id, 'user', 'Fictional crew press');
  const after = served(board);
  expect(after).toEqual(rebuilt(board));
  const preview = (value: typeof before, thread: string) =>
    value.messages.find((item) => item.threadId === thread);
  expect(preview(after, other.id)?.content).toBe('Fictional crew press');
  // Frozen rows the append did not touch are the same objects, notifications included.
  expect(preview(after, 'scout')).toBe(preview(before, 'scout'));
  expect(after.notificationMessages).toBe(before.notificationMessages);
  expect(after.threads.scout).toBe(before.threads.scout);
});

it('patches a new thread and its first message into the rebuilt position, then an agent reply into notifications', async () => {
  const { context, board, other } = await messagesSetup();
  const before = served(board);
  // A first press on a job: its conversation is created, then its first message is sent.
  const added = createConversation(context, {
    title: 'Another fictional thread',
    participants: ['writer'],
  });
  post(context, added.id, 'user', 'Fictional first message');
  const after = served(board);
  expect(after).toEqual(rebuilt(board));
  expect(after.messages.find((item) => item.threadId === other.id)).toBe(
    before.messages.find((item) => item.threadId === other.id),
  );
  expect(after.notificationMessages).toBe(before.notificationMessages);
  const reply = post(context, added.id, 'writer', 'Fictional answer');
  const replied = served(board);
  expect(replied).toEqual(rebuilt(board));
  expect(replied.notificationMessages!.some((item) => item.id === reply.id)).toBe(true);
});

it('rebuilds when a conversation change can change which messages notify', async () => {
  const { board, other, reply } = await messagesSetup();
  const before = served(board);
  expect(before.notificationMessages!.some((item) => item.id === reply.id)).toBe(true);
  const current = board.get<Conversation>('conversation', other.id);
  board.record('conversation', { ...current, leadId: 'scout' }, 'user', 'Fixture lead change');
  const after = served(board);
  expect(after).toEqual(rebuilt(board));
  expect(after.notificationMessages!.some((item) => item.id === reply.id)).toBe(false);
});

it('patches an edited message and rebuilds after a deleted conversation', async () => {
  const { context, board, other } = await messagesSetup();
  const reply = post(context, 'scout', 'scout', 'Fictional draft reply');
  served(board);
  save(board, { ...reply, content: 'Fictional edited reply' });
  const edited = served(board);
  expect(edited).toEqual(rebuilt(board));
  expect(edited.notificationMessages!.find((item) => item.id === reply.id)?.content).toBe(
    'Fictional edited reply',
  );
  deleteConversation(context, other.id);
  const deleted = served(board);
  expect(deleted).toEqual(rebuilt(board));
  expect(deleted.threads[other.id]).toBeUndefined();
});

it('rebuilds when another connection writes, then patches later appends on top', async () => {
  const { context, board } = await messagesSetup();
  const reply = post(context, 'scout', 'scout', 'Fictional saved reply');
  served(board);
  const connection = new Database(join(context.directory, 'pitchcrew.db'));
  try {
    connection
      .prepare(
        "UPDATE entities SET json = json_set(json,'$.content','Fictional outside edit') WHERE kind='message' AND id=?",
      )
      .run(reply.id);
  } finally {
    connection.close();
  }
  expect(JSON.stringify(served(board).messages)).toContain('Fictional outside edit');
  expect(served(board)).toEqual(rebuilt(board));
  post(context, 'scout', 'user', 'Fictional later press');
  expect(served(board)).toEqual(rebuilt(board));
});
