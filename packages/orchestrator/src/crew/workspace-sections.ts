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
  patchWorkspaceCards,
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
 * `patch`, when given, updates the cached value from this connection's events since its cursor;
 * it returns `undefined` to rebuild, and every commit by another connection rebuilds.
 */
export const workspaceSection = <T>(
  kinds: readonly BoardEvent['kind'][],
  build: (board: Board, deferDetails: boolean) => T,
  patch?: (
    board: Board,
    deferDetails: boolean,
    previous: Frozen<T>,
    from: number,
    to: number,
  ) => Frozen<T> | undefined,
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
      const current = cached?.version === version ? cached : undefined;
      if (
        current &&
        (current.cursor === head || !changed(board.db).get(current.cursor, head, ...kinds))
      ) {
        current.cursor = head;
        return current.value;
      }
      const patched = current && patch?.(board, deferDetails, current.value, current.cursor, head);
      // Frozen parts are skipped, so freezing a patched value walks only what it read again.
      const value = freeze((patched ?? build(board, deferDetails)) as T);
      entries.set(deferDetails, { cursor: head, version, value });
      return value;
    });
  };
};

export const cachedWorkspaceCards = workspaceSection(['card'], workspaceCards, patchWorkspaceCards);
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
// The conversation fields the sections read: notification eligibility, and deletion.
const conversationFields = (prefix: string) =>
  `json_array(${['kind', 'leadId', 'notifyAll', 'deletedAt'].map((key) => `json_extract(json,'${prefix}${key}')`).join(',')})`;
const messageChanges = fixedRead(`SELECT json_extract(json,'$.kind') AS kind,
  json_extract(json,'$.entityId') AS id, json_extract(json,'$.data.threadId') AS thread,
  json_extract(json,'$.data.from') AS sender, ${conversationFields('$.data.')} AS fields
  FROM events WHERE id > ? AND id <= ?
  AND json_extract(json,'$.kind') IN (${messageKinds.map(() => '?').join(',')}) LIMIT ${patchLimit + 1}`);
const savedConversationFields = fixedRead(
  `SELECT id, ${conversationFields('$.')} AS fields FROM entities WHERE kind='conversation'`,
);
type MessageChange = {
  kind: string;
  id: string;
  thread: string | null;
  sender: string | null;
  fields: string;
};
type MessageCache = SectionCache<MessageSections> & {
  conversations: ReadonlyMap<string, string>;
};

const buildMessageSections = (board: Board): Omit<MessageCache, 'cursor' | 'version'> => {
  const { messages, notificationMessages, messageHistory } = workspaceMessages(board);
  const rows = savedConversationFields(board.db).all() as { id: string; fields: string }[];
  return {
    value: freeze({
      messages,
      notificationMessages: notificationMessages!,
      threads: messageHistory!.threads,
    }),
    conversations: new Map(rows.map((row) => [row.id, row.fields])),
  };
};

/**
 * Applies message events to the cached sections: each changed thread's row is re-read and every
 * other frozen row kept. Notifications are re-read only when a message that can be one changed,
 * since user and system messages never qualify. A conversation event matters only when it changes
 * the fields the sections read, or creates a conversation for a thread that already has messages;
 * the activity stamp each message adds does neither. Anything else rebuilds.
 */
const patchMessageSections = (
  board: Board,
  { value, conversations }: MessageCache,
  changes: MessageChange[],
): Omit<MessageCache, 'cursor' | 'version'> | undefined => {
  if (changes.length > patchLimit) return undefined;
  const fields = new Map(conversations);
  for (const change of changes) {
    if (change.kind === 'message' && change.thread) continue;
    if (change.kind !== 'conversation') return undefined;
    const known = fields.get(change.id);
    if (known === undefined ? Object.hasOwn(value.threads, change.id) : known !== change.fields)
      return undefined;
    fields.set(change.id, change.fields);
  }
  const messages = changes.filter((change) => change.kind === 'message');
  const changed = new Set(messages.map((change) => change.thread!));
  const rows = new Map(messageThreads(board, [...changed]).map((row) => [row.thread, row]));
  const notified = new Set(value.notificationMessages.map((item) => item.id));
  const notify = messages.some(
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
    value: freeze({
      messages: previews,
      notificationMessages: notify
        ? notificationMessages(board)
        : (value.notificationMessages as ChatMessage[]),
      threads,
    }),
    conversations: fields,
  };
};

const messageCaches = new WeakMap<Board, MessageCache>();
/** Like `workspaceSection`, but patches the cached value when only messages were appended or edited. */
const messageSections = (board: Board): Frozen<MessageSections> => {
  if (board.db.inTransaction && !views.has(board)) return buildMessageSections(board).value;
  return readView(board, () => {
    const version = readDataVersion(board.db);
    const head = readEventHead(board.db);
    const cached = messageCaches.get(board);
    if (cached?.version === version && cached.cursor === head) return cached.value;
    const changes =
      cached?.version === version
        ? (messageChanges(board.db).all(cached.cursor, head, ...messageKinds) as MessageChange[])
        : undefined;
    const next =
      cached && changes
        ? changes.length
          ? patchMessageSections(board, cached, changes)
          : cached
        : undefined;
    const entry = { ...(next ?? buildMessageSections(board)), cursor: head, version };
    messageCaches.set(board, entry);
    return entry.value;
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
