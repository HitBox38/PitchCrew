import {
  isNotificationMessage,
  type ChatMessage,
  type Conversation,
  type PipelineReview,
  type RoleProposal,
  type UserInputRequest,
  type WorkspaceMessages,
} from '@pitchcrew/core';
import type { Board } from '../index.ts';

const threadRows = (where: string) => `SELECT json_extract(json,'$.threadId') AS thread,
    count(*) AS count, max(rowid) AS latest,
    max(CASE WHEN json_extract(json,'$.from') != 'user' THEN json_extract(json,'$.createdAt') ELSE '' END) AS incomingAt
    FROM entities WHERE kind='message'${where}
    GROUP BY json_extract(json,'$.threadId') ORDER BY json_extract(json,'$.threadId')`;

export interface MessageThread {
  thread: string;
  preview: ChatMessage;
  count: number;
  incomingAt: string;
}

/** Each thread's small latest-message preview and counts, in thread order; or only `threads`. */
export const messageThreads = (board: Board, threads?: readonly string[]): MessageThread[] => {
  const rows = (
    threads
      ? threads.flatMap((thread) =>
          board.db.prepare(threadRows(" AND json_extract(json,'$.threadId') = ?")).all(thread),
        )
      : board.db.prepare(threadRows('')).all()
  ) as { thread: string; count: number; latest: number; incomingAt: string }[];
  const get = board.db.prepare('SELECT json FROM entities WHERE rowid=?');
  return rows.map((row) => {
    const message = JSON.parse((get.get(row.latest) as { json: string }).json) as ChatMessage;
    return {
      thread: row.thread,
      preview: { ...message, content: message.content.slice(0, 240) },
      count: row.count,
      incomingAt: row.incomingAt,
    };
  });
};

/** The latest 100 messages the UI notifies about; user and system messages never qualify. */
export const notificationMessages = (board: Board): ChatMessage[] => {
  const data = {
    conversations: board.list<Conversation>('conversation'),
    userInputs: board.list<UserInputRequest>('user_input'),
  };
  const notices = new Set([
    ...board
      .list<RoleProposal>('proposal')
      .flatMap((p) => (p.noticeMessageId ? [p.noticeMessageId] : [])),
    ...board.list<PipelineReview>('pipeline_review').map((p) => p.noticeMessageId),
  ]);
  const found: ChatMessage[] = [];
  const candidates = board.db.prepare(`SELECT id, json_set(json,'$.content','') AS json
    FROM entities WHERE kind='message' AND json_extract(json,'$.from') NOT IN ('user','system')
    ORDER BY json_extract(json,'$.createdAt') DESC, id`);
  for (const row of candidates.iterate() as Iterable<{ id: string; json: string }>) {
    if (!isNotificationMessage(JSON.parse(row.json) as ChatMessage, data, notices)) continue;
    found.push(board.get<ChatMessage>('message', row.id));
    if (found.length === 100) break;
  }
  return found;
};

/** Project small previews and the same latest 100 eligible notifications as the UI. */
export const workspaceMessages = (board: Board): WorkspaceMessages => {
  const threads = messageThreads(board);
  return {
    messages: threads.map((row) => row.preview),
    notificationMessages: notificationMessages(board),
    messageHistory: {
      revision: messageHistoryRevision(board),
      threads: Object.fromEntries(
        threads.map((row) => [row.thread, { count: row.count, incomingAt: row.incomingAt }]),
      ),
    },
  };
};

/** Open transcripts refetch when this changes, including delivery, run and task changes. */
export const messageHistoryRevision = (board: Board): string => {
  const event = board.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number };
  const changes = board.db.prepare('SELECT total_changes() AS n').get() as { n: number };
  return `${event.id}:${changes.n}:${board.db.pragma('data_version', { simple: true })}`;
};
