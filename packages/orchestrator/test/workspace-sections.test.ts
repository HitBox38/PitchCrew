import type { ChatMessage } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { workspaceMessages, type Board } from '@pitchcrew/board';
import { readDataVersion } from '../src/crew/board-cursor.ts';
import { createConversation } from '../src/crew/conversations.ts';
import { deleteConversation } from '../src/crew/delete-conversation.ts';
import { cachedWorkspaceMessages } from '../src/crew/workspace-sections.ts';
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

const message = (threadId: string, from: string, content: string): ChatMessage => ({
  id: randomUUID(),
  threadId,
  from,
  to: from === 'user' ? 'scout' : 'user',
  content,
  cardId: null,
  runId: null,
  createdAt: new Date().toISOString(),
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
const messagesSetup = async () => {
  const context = await crewContext('pitchcrew-message-patch-');
  const other = createConversation(context, {
    title: 'Fictional side thread',
    participants: ['writer'],
  });
  save(context.board, message('scout', 'scout', 'Fictional scout reply'));
  save(context.board, message(other.id, 'writer', 'Fictional writer reply'));
  return { context, board: context.board, other };
};

it('patches an appended user message into its own thread row and keeps every other row', async () => {
  const { board, other } = await messagesSetup();
  const before = served(board);
  save(board, message('scout', 'user', 'Fictional crew press'));
  const after = served(board);
  expect(after).toEqual(rebuilt(board));
  const preview = (value: typeof before, thread: string) =>
    value.messages.find((item) => item.threadId === thread);
  expect(preview(after, 'scout')?.content).toBe('Fictional crew press');
  // Frozen rows the append did not touch are the same objects, notifications included.
  expect(preview(after, other.id)).toBe(preview(before, other.id));
  expect(after.notificationMessages).toBe(before.notificationMessages);
  expect(after.threads[other.id]).toBe(before.threads[other.id]);
});

it('patches a new thread and its first message into the rebuilt position, then an agent reply into notifications', async () => {
  const { context, board, other } = await messagesSetup();
  const before = served(board);
  // A first press on a job: its conversation is created, then its first message is saved.
  const added = createConversation(context, {
    title: 'Another fictional thread',
    participants: ['writer'],
  });
  save(board, message(added.id, 'user', 'Fictional first message'));
  const after = served(board);
  expect(after).toEqual(rebuilt(board));
  expect(after.messages.find((item) => item.threadId === other.id)).toBe(
    before.messages.find((item) => item.threadId === other.id),
  );
  expect(after.notificationMessages).toBe(before.notificationMessages);
  const reply = message(added.id, 'writer', 'Fictional answer');
  save(board, reply);
  const replied = served(board);
  expect(replied).toEqual(rebuilt(board));
  expect(replied.notificationMessages!.some((item) => item.id === reply.id)).toBe(true);
});

it('patches an edited message and rebuilds after a deleted conversation', async () => {
  const { context, board, other } = await messagesSetup();
  const reply = message('scout', 'scout', 'Fictional draft reply');
  save(board, reply);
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
  const reply = message('scout', 'scout', 'Fictional saved reply');
  save(board, reply);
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
  save(board, message('scout', 'user', 'Fictional later press'));
  expect(served(board)).toEqual(rebuilt(board));
});
