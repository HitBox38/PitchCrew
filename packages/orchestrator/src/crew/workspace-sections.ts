import {
  fixedRead,
  messageHistoryRevision,
  messageThreads,
  notificationMessages,
  workspaceMessages,
  type Board,
} from '@pitchcrew/board';
import type { BoardEvent, ChatMessage, WorkspaceMessages } from '@pitchcrew/core';
import { readDataVersion, readEventHead } from './board-cursor.ts';
import { freeze, type Frozen } from './frozen.ts';
import {
  workspaceCards,
  workspaceChatRequests,
  workspaceTasks,
  workspaceUserInputs,
} from './workspace-projection.ts';

interface SectionCache<T> {
  cursor: number;
  version: number;
  value: Frozen<T>;
}

// Read transactions opened here. Sections read inside one may use and fill their caches.
const views = new WeakSet<Board>();

/** Runs `read` in one read transaction, so every value it reads comes from one snapshot. */
const readView = <T>(board: Board, read: () => T): T => {
  if (board.db.inTransaction) return read();
  return board.db.transaction(() => {
    views.add(board);
    try {
      return read();
    } finally {
      views.delete(board);
    }
  })();
};

/**
 * Reuses a workspace section until an event of one of its kinds is recorded or another connection
 * commits. `data_version` is read inside the read transaction that checks and rebuilds, so it names
 * the snapshot the value comes from. Values are frozen when built, because every caller shares them.
 */
export const workspaceSection = <T>(
  kinds: readonly BoardEvent['kind'][],
  build: (board: Board, deferDetails: boolean) => T,
) => {
  const changed = fixedRead(`SELECT 1 FROM events WHERE id > ? AND id <= ?
    AND json_extract(json,'$.kind') IN (${kinds.map(() => '?').join(',')}) LIMIT 1`);
  const caches = new WeakMap<Board, Map<boolean, SectionCache<T>>>();
  return (board: Board, deferDetails = false): Frozen<T> => {
    // An outer write transaction may still roll back. Never cache its uncommitted projections.
    if (board.db.inTransaction && !views.has(board)) return freeze(build(board, deferDetails));
    return readView(board, () => {
      const version = readDataVersion(board.db);
      const head = readEventHead(board.db);
      const entries = caches.get(board) ?? new Map<boolean, SectionCache<T>>();
      caches.set(board, entries);
      const cached = entries.get(deferDetails);
      if (
        cached?.version === version &&
        (cached.cursor === head || !changed(board.db).get(cached.cursor, head, ...kinds))
      ) {
        cached.cursor = head;
        return cached.value;
      }
      const value = freeze(build(board, deferDetails));
      entries.set(deferDetails, { cursor: head, version, value });
      return value;
    });
  };
};

export const cachedWorkspaceCards = workspaceSection(['card'], workspaceCards);
export const cachedWorkspaceChatRequests = workspaceSection(
  ['chat_request', 'conversation'],
  workspaceChatRequests,
);
export const cachedWorkspaceUserInputs = workspaceSection(['user_input'], workspaceUserInputs);
export const cachedWorkspaceTasks = workspaceSection(['task'], workspaceTasks);
type MessageSections = {
  messages: ChatMessage[];
  notificationMessages: ChatMessage[];
  threads: Record<string, { count: number; incomingAt: string }>;
};
const messageKinds = ['message', 'conversation', 'user_input', 'proposal', 'pipeline_review'];
// More message events than this since the cached read rebuild instead of patching row by row.
const patchLimit = 32;
const messageChanges = fixedRead(`SELECT json_extract(json,'$.kind') AS kind,
  json_extract(json,'$.entityId') AS id, json_extract(json,'$.data.threadId') AS thread,
  json_extract(json,'$.data.from') AS sender FROM events WHERE id > ? AND id <= ?
  AND json_extract(json,'$.kind') IN (${messageKinds.map(() => '?').join(',')}) LIMIT ${patchLimit + 1}`);
type MessageChange = { kind: string; id: string; thread: string | null; sender: string | null };

const buildMessageSections = (board: Board): MessageSections => {
  const { messages, notificationMessages, messageHistory } = workspaceMessages(board);
  return {
    messages,
    notificationMessages: notificationMessages!,
    threads: messageHistory!.threads,
  };
};

/**
 * Applies message events to the cached sections: each changed thread's row is re-read and every
 * other frozen row kept. Notifications are re-read only when a message that can be one changed,
 * since user and system messages never qualify. A conversation event for a thread without
 * messages (a job's first press creates one) changes neither. Anything else rebuilds.
 */
const patchMessageSections = (
  board: Board,
  value: Frozen<MessageSections>,
  changes: MessageChange[],
): MessageSections | undefined => {
  const relevant = changes.filter(
    (change) => change.kind !== 'conversation' || Object.hasOwn(value.threads, change.id),
  );
  if (
    changes.length > patchLimit ||
    relevant.some((change) => change.kind !== 'message' || !change.thread)
  )
    return undefined;
  const changed = new Set(relevant.map((change) => change.thread!));
  const rows = new Map(messageThreads(board, [...changed]).map((row) => [row.thread, row]));
  const notified = new Set(value.notificationMessages.map((item) => item.id));
  const notify = relevant.some(
    (change) => (change.sender !== 'user' && change.sender !== 'system') || notified.has(change.id),
  );
  // Previews keep thread order; a new thread goes where the rebuild's ORDER BY puts it.
  const previews = value.messages.filter(
    (item) => !changed.has(item.threadId) || rows.has(item.threadId),
  ) as ChatMessage[];
  const threads = { ...value.threads } as MessageSections['threads'];
  for (const thread of changed) delete threads[thread];
  for (const row of rows.values()) {
    const index = previews.findIndex((item) => item.threadId >= row.thread);
    if (previews[index]?.threadId === row.thread) previews[index] = row.preview;
    else previews.splice(index < 0 ? previews.length : index, 0, row.preview);
    threads[row.thread] = { count: row.count, incomingAt: row.incomingAt };
  }
  return {
    messages: previews,
    notificationMessages: notify
      ? notificationMessages(board)
      : (value.notificationMessages as ChatMessage[]),
    threads,
  };
};

const messageCaches = new WeakMap<Board, SectionCache<MessageSections>>();
/** Like `workspaceSection`, but patches the cached value when only messages were appended or edited. */
const messageSections = (board: Board): Frozen<MessageSections> => {
  if (board.db.inTransaction && !views.has(board)) return freeze(buildMessageSections(board));
  return readView(board, () => {
    const version = readDataVersion(board.db);
    const head = readEventHead(board.db);
    const cached = messageCaches.get(board);
    if (cached?.version === version && cached.cursor === head) return cached.value;
    const changes =
      cached?.version === version
        ? (messageChanges(board.db).all(cached.cursor, head, ...messageKinds) as MessageChange[])
        : undefined;
    const value =
      cached && changes && !changes.length
        ? cached.value
        : freeze(
            (cached && changes && patchMessageSections(board, cached.value, changes)) ??
              buildMessageSections(board),
          );
    messageCaches.set(board, { cursor: head, version, value });
    return value;
  });
};

/**
 * Cached previews and notifications, with a live transcript revision that every change advances.
 * Both come from one read, so the revision never names a newer state than the previews show.
 */
export const cachedWorkspaceMessages = (board: Board): Frozen<WorkspaceMessages> =>
  readView(board, () => {
    const { messages, notificationMessages, threads } = messageSections(board);
    return {
      messages,
      notificationMessages,
      messageHistory: { revision: messageHistoryRevision(board), threads },
    };
  });
