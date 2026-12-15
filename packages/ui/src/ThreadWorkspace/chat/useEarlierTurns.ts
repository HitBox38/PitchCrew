import { useMemo, useState } from 'react';
import type { ChatMessage, ConversationHistoryPage, Snapshot } from '@pitchcrew/core';
import { transcriptRoundIds } from '@pitchcrew/core/transcript-order';
import { api } from '@/api.ts';
import { transcriptItems, type TranscriptItem } from '@/ChatTurn/helpers.ts';
import { historyWindow } from '@/ChatView/history.ts';

type EarlierPage = Pick<ConversationHistoryPage, 'items' | 'older' | 'roundIds'>;
interface Source {
  data: Snapshot;
  thread: string;
  /** The thread's saved messages when the snapshot carries them instead of history pages. */
  messages?: ChatMessage[];
}
interface ShownPage {
  anchor: string | null;
  older: string | null;
  items: TranscriptItem[];
}
interface Earlier {
  /** The thread and page these turns sit above. Navigating to another page starts over. */
  key: string;
  items: TranscriptItem[];
  roundIds: string[];
  /** Where the next earlier page starts. Undefined until one loads: the shown page knows it. */
  cursor?: string | null;
  loading: boolean;
  error: string;
}

const fetchEarlier = async ({ data, thread, messages }: Source, anchor: string) => {
  if (data.messageHistory !== undefined)
    return api<ConversationHistoryPage>(
      `/conversations/${thread}/history?anchor=${encodeURIComponent(anchor)}`,
    );
  const saved = messages ?? data.messages.filter((message) => message.threadId === thread);
  const all = transcriptItems(saved, data.runs, thread, {
    requests: data.chatRequests,
    tasks: data.tasks,
  });
  const page = historyWindow(all, anchor);
  const rounds = (data.delegationRounds ?? []).filter((round) => round.threadId === thread);
  return { ...page, roundIds: transcriptRoundIds(all, data.chatRequests ?? [], rounds, page) };
};

/** Loads earlier turns in front of the shown page, as many pages as the reader asks for. */
export const useEarlierTurns = (source: Source, page: ShownPage) => {
  const key = `${source.thread}:${page.anchor ?? ''}`;
  const blank: Earlier = { key, items: [], roundIds: [], loading: false, error: '' };
  const [stored, setStored] = useState<Earlier>(blank);
  const state = stored.key === key ? stored : blank;
  const cursor = state.cursor === undefined ? page.older : state.cursor;
  const ids = useMemo(() => new Set(state.items.map((item) => item.id)), [state.items]);
  const load = () => {
    if (!cursor || state.loading) return;
    const update = (next: (current: Earlier) => Partial<Earlier>) =>
      setStored((current) => {
        const base = current.key === key ? current : blank;
        return { ...base, ...next(base) };
      });
    update(() => ({ loading: true, error: '' }));
    fetchEarlier(source, cursor).then(
      (earlier: EarlierPage) =>
        update((current) => {
          const shown = new Set([...current.items, ...page.items].map((item) => item.id));
          return {
            loading: false,
            items: [...earlier.items.filter((item) => !shown.has(item.id)), ...current.items],
            roundIds: [...new Set([...(earlier.roundIds ?? []), ...current.roundIds])],
            // A page that does not move back cannot load anything further.
            cursor: earlier.older === cursor ? null : earlier.older,
          };
        }),
      () => update(() => ({ loading: false, error: 'Could not load earlier turns. Try again.' })),
    );
  };
  return {
    items: state.items,
    ids,
    roundIds: state.roundIds,
    /** Where the next earlier page starts, or null once the first turn is shown. */
    older: cursor ?? null,
    loading: state.loading,
    error: state.error,
    load,
  };
};
