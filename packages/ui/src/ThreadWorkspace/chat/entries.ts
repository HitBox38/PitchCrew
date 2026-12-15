import type { Run, Snapshot, TranscriptItem } from '@pitchcrew/core';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { runOf } from '@/ChatView/transcript-entry.ts';

/** What the log draws: its entries, and whether more of the thread lies before or after them. */
export interface ThreadPage {
  items: TranscriptItem[];
  older: string | null;
  newer: string | null;
  roundIds?: string[];
}

export const timedRun = (run: Run) => {
  const start = Date.parse(run.startedAt);
  if (run.finishedAt) return Date.parse(run.finishedAt) >= start;
  return run.status === 'running' && Number.isFinite(start);
};

// History omits completed turns without steps. A saved reply may still identify its exact run.
// Keep the original history page and its cursor unchanged.
export const withCompletedTurns = (items: TranscriptItem[], data: Snapshot) => {
  const shown = new Set(items.flatMap((item) => (item.kind === 'turn' ? [item.run.id] : [])));
  const entries: TranscriptItem[] = [];
  for (const item of items) {
    if (item.kind === 'message') {
      const { message } = item;
      const run = !message.notification && !message.userInput && runOf(data, message);
      if (
        run &&
        run.status === 'completed' &&
        run.threadId === message.threadId &&
        run.roleId === message.from &&
        !run.reviewSeatReservation &&
        !run.activity?.length &&
        !shown.has(run.id) &&
        timedRun(run)
      ) {
        shown.add(run.id);
        entries.push({ kind: 'turn', id: `turn-${run.id}`, createdAt: item.createdAt, run });
      }
    }
    entries.push(item);
  }
  return entries.length === items.length ? items : entries;
};

// Memoized rows must not hold on to a draft or its files while the user keeps typing.
export const messageContext = (chat: ChatViewModel) => {
  const { data, thread, name, participants, readOnly, reduced, conversation, streamingIds } = chat;
  return { data, thread, name, participants, readOnly, reduced, conversation, streamingIds };
};

/** Nothing has been said, asked or started here yet, so the thread shows its welcome. */
export const emptyThread = (
  chat: ChatViewModel,
  history: { loading: boolean; error: string; total: number; pending: boolean },
) =>
  !history.loading &&
  !history.error &&
  !history.total &&
  !history.pending &&
  !chat.messages.length &&
  !chat.questions.length &&
  !chat.running.length &&
  !chat.data.delegationRounds?.some((round) => round.threadId === chat.thread);

// An open question lives in the dock. Search and the timeline must agree on what is visible.
export const visibleEntries = (items: TranscriptItem[], questionId?: string) =>
  questionId
    ? items.filter(
        (item) =>
          item.kind !== 'message' ||
          item.message.userInput?.kind !== 'question' ||
          item.message.userInput.id !== questionId,
      )
    : items;

export const matchingMessages = (items: TranscriptItem[], text: string) => {
  const query = text.toLowerCase().trim();
  if (!query) return [];
  return items.flatMap((item) =>
    item.kind === 'message' && item.message.content.toLowerCase().includes(query)
      ? [item.message.id]
      : [],
  );
};

export const joinedToRun = (previous: TranscriptItem | undefined, current: TranscriptItem) =>
  current.kind === 'message' &&
  previous?.kind === 'turn' &&
  current.message.runId === previous.run.id &&
  current.message.from === previous.run.roleId;

export const startsDay = (previous: TranscriptItem | undefined, current: TranscriptItem) =>
  previous
    ? new Date(previous.createdAt).toDateString() !== new Date(current.createdAt).toDateString()
    : new Date().toDateString() !== new Date(current.createdAt).toDateString();
