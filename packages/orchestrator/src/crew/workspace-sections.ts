import { fixedRead, messageHistoryRevision, workspaceMessages, type Board } from '@pitchcrew/board';
import type { BoardEvent, WorkspaceMessages } from '@pitchcrew/core';
import { readDataVersion, readEventHead } from './board-cursor.ts';
import {
  workspaceCards,
  workspaceChatRequests,
  workspaceTasks,
  workspaceUserInputs,
} from './workspace-projection.ts';

interface SectionCache<T> {
  cursor: number;
  version: number;
  value: T;
}

/**
 * Reuses a workspace section until an event of one of its kinds is recorded or another connection
 * commits. `data_version` is read before the read transaction that checks and rebuilds, so a
 * concurrent commit can only cause an extra rebuild. Returned values are shared: never mutate them.
 */
export const workspaceSection = <T>(
  kinds: readonly BoardEvent['kind'][],
  build: (board: Board, deferDetails: boolean) => T,
) => {
  const changed = fixedRead(`SELECT 1 FROM events WHERE id > ? AND id <= ?
    AND json_extract(json,'$.kind') IN (${kinds.map(() => '?').join(',')}) LIMIT 1`);
  const caches = new WeakMap<Board, Map<boolean, SectionCache<T>>>();
  return (board: Board, deferDetails = false): T => {
    // An outer transaction may still roll back. Never cache its uncommitted projections.
    if (board.db.inTransaction) return build(board, deferDetails);
    const version = readDataVersion(board.db);
    return board.db.transaction(() => {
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
      const value = build(board, deferDetails);
      entries.set(deferDetails, { cursor: head, version, value });
      return value;
    })();
  };
};

export const cachedWorkspaceCards = workspaceSection(['card'], workspaceCards);
export const cachedWorkspaceChatRequests = workspaceSection(
  ['chat_request', 'conversation'],
  workspaceChatRequests,
);
export const cachedWorkspaceUserInputs = workspaceSection(['user_input'], workspaceUserInputs);
export const cachedWorkspaceTasks = workspaceSection(['task'], workspaceTasks);
const messageSections = workspaceSection(
  ['message', 'conversation', 'user_input', 'proposal', 'pipeline_review'],
  (board) => {
    const { messages, notificationMessages, messageHistory } = workspaceMessages(board);
    return { messages, notificationMessages, threads: messageHistory!.threads };
  },
);

/** Cached previews and notifications, with a live transcript revision that every change advances. */
export const cachedWorkspaceMessages = (board: Board): WorkspaceMessages => {
  const { messages, notificationMessages, threads } = messageSections(board);
  return {
    messages,
    notificationMessages,
    messageHistory: { revision: messageHistoryRevision(board), threads },
  };
};
