import { useEffect, useMemo, useRef, useState } from 'react';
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
  start?: number;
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
  /** The shown page last seen while earlier turns are open, so slid-off head items stay bridged. */
  pageItems?: TranscriptItem[];
}

const samePageBounds = (a: TranscriptItem[] | undefined, b: TranscriptItem[]) =>
  !!a && a.length === b.length && a[0]?.id === b[0]?.id && a.at(-1)?.id === b.at(-1)?.id;

/** Keeps entries that slid off the front of a moving window attached to loaded earlier turns. */
export const bridgeSlidItems = (
  earlier: TranscriptItem[],
  previousPage: TranscriptItem[] | undefined,
  currentPage: TranscriptItem[],
): TranscriptItem[] => {
  if (!earlier.length || !previousPage?.length || !currentPage.length) return earlier;
  const cut = previousPage.findIndex((item) => item.id === currentPage[0]!.id);
  if (cut <= 0) return earlier;
  const known = new Set(earlier.map((item) => item.id));
  const slid = previousPage.slice(0, cut).filter((item) => !known.has(item.id));
  return slid.length ? [...earlier, ...slid] : earlier;
};

export const localHistoryPage = (
  data: Snapshot,
  thread: string,
  anchor: string | null,
  messages?: ChatMessage[],
) => {
  const saved = messages ?? data.messages.filter((message) => message.threadId === thread);
  const all = transcriptItems(saved, data.runs, thread, {
    requests: data.chatRequests,
    tasks: data.tasks,
  });
  const page = historyWindow(all, anchor);
  const rounds = (data.delegationRounds ?? []).filter((round) => round.threadId === thread);
  return {
    ...page,
    anchor,
    total: all.length,
    roundIds: transcriptRoundIds(all, data.chatRequests ?? [], rounds, page),
  };
};

const fetchEarlier = async (
  { data, thread, messages }: Source,
  anchor: string,
  signal: AbortSignal,
): Promise<EarlierPage> =>
  data.messageHistory !== undefined
    ? api<ConversationHistoryPage>(
        `/conversations/${thread}/history?anchor=${encodeURIComponent(anchor)}`,
        'GET',
        undefined,
        signal,
      )
    : localHistoryPage(data, thread, anchor, messages);

/** Loads earlier turns in front of the shown page, as many pages as the reader asks for. */
export const useEarlierTurns = (source: Source, page: ShownPage) => {
  const key = `${source.thread}:${page.anchor ?? ''}`;
  const blank: Earlier = { key, items: [], roundIds: [], loading: false, error: '' };
  const [stored, setStored] = useState<Earlier>(blank);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [key],
  );
  const state = stored.key === key ? stored : blank;
  // Bridge entries that slide off the front of a moving window once earlier turns are open.
  const bridged = bridgeSlidItems(state.items, state.pageItems, page.items);
  if (
    state.items.length > 0 &&
    (bridged !== state.items || !samePageBounds(state.pageItems, page.items))
  )
    setStored({ ...state, items: bridged, pageItems: page.items });
  const initialOlder = page.start !== undefined && page.start <= 0 ? null : page.older;
  const cursor = state.cursor === undefined ? initialOlder : state.cursor;
  // Re-filter against the current page so live refetches can never introduce duplicate keys.
  const items = useMemo(() => {
    if (!bridged.length) return bridged;
    const shown = new Set(page.items.map((item) => item.id));
    const unique = bridged.filter((item) => !shown.has(item.id));
    return unique.length === bridged.length ? bridged : unique;
  }, [bridged, page.items]);
  const load = () => {
    if (!cursor || state.loading) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const update = (next: (current: Earlier) => Partial<Earlier>) => {
      if (controller.signal.aborted) return;
      setStored((current) => {
        if (controller.signal.aborted) return current;
        const base = current.key === key ? current : blank;
        return { ...base, ...next(base) };
      });
    };
    update((current) => ({ loading: true, error: '', pageItems: current.pageItems ?? page.items }));
    fetchEarlier(source, cursor, controller.signal).then(
      (earlier) => {
        if (active.current === controller) active.current = null;
        update((current) => {
          const loaded = new Set(current.items.map((item) => item.id));
          return {
            loading: false,
            items: [...earlier.items.filter((item) => !loaded.has(item.id)), ...current.items],
            roundIds: [...new Set([...(earlier.roundIds ?? []), ...current.roundIds])],
            // A page that does not move back cannot load anything further.
            cursor: earlier.older === cursor ? null : earlier.older,
          };
        });
      },
      () => {
        if (active.current === controller) active.current = null;
        update(() => ({ loading: false, error: 'Could not load earlier turns. Try again.' }));
      },
    );
  };
  return {
    items,
    roundIds: state.roundIds,
    /** Where the next earlier page starts, or null once the first turn is shown. */
    older: cursor ?? null,
    loading: state.loading,
    error: state.error,
    load,
  };
};
