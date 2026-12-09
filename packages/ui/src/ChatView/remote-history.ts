import { runLifecycle } from '@pitchcrew/core/lifecycles';
import type {
  ConversationHistoryPage,
  ChatMessage,
  Run,
  ChatRequest,
  AgentTask,
} from '@pitchcrew/core';
import { transcriptItems, type TranscriptItem } from '../ChatTurn/helpers.ts';
import { historyWindow } from './history.ts';

export const liveHistoryItems = (
  page: ConversationHistoryPage,
  streaming: ChatMessage[],
  runs: Run[],
  thread: string,
  context: { requests?: ChatRequest[]; tasks?: AgentTask[] } = {},
): TranscriptItem[] => {
  const existing = new Map(page.items.map((item) => [item.id, item]));
  const pageRuns = new Map(
    page.items.flatMap((item) => (item.kind === 'turn' ? [[item.run.id, item.run] as const] : [])),
  );
  for (const run of runs) {
    const previous = pageRuns.get(run.id);
    if (previous)
      pageRuns.set(run.id, { ...previous, ...run, activity: run.activity ?? previous.activity });
    else if (runLifecycle.is('live', run.status)) pageRuns.set(run.id, run);
  }
  const messages = page.items.flatMap((item) => (item.kind === 'message' ? [item.message] : []));
  const saved = new Set(messages.map((message) => message.id));
  const liveMessages = [
    ...messages,
    ...streaming.filter((message) => message.threadId === thread && !saved.has(message.id)),
  ];
  const items = transcriptItems(liveMessages, [...pageRuns.values()], thread, {
    ...context,
    positions: new Map(page.items.map((item) => [item.id, item.createdAt])),
    dispatchRuns: [...runs, ...pageRuns.values()],
  }).map((item) =>
    item.kind === 'turn' &&
    !liveMessages.some(
      (message) =>
        message.runId === item.run.id &&
        message.from === item.run.roleId &&
        !message.notification &&
        !message.userInput,
    )
      ? { ...item, createdAt: existing.get(item.id)?.createdAt ?? item.createdAt }
      : item,
  );
  return historyWindow(items, null).items;
};

/**
 * What the reader has seen on the latest page stays put. Entries above the newest window stay
 * until the reader navigates, so the window dropping its oldest entry (or a refetched page drawing
 * the cut differently) never shifts the transcript. Until the next saved page arrives
 * (`untilRefetch`), entries that leave the live data stay too: a finished reply leaves the stream,
 * and a finished turn the live runs, before the refetched page brings their saved copies. A partial
 * preview withdrawn by a still-running turn (e.g. before a tool call) leaves immediately instead of
 * lingering as if finalized, provided it has not already been saved as a final reply.
 */
export const keepShownItems = (
  shown: TranscriptItem[],
  items: TranscriptItem[],
  untilRefetch: boolean,
  activeRunIds?: ReadonlySet<string>,
  savedMessageIds?: ReadonlySet<string>,
) => {
  const ids = new Set(items.map((item) => item.id));
  if (!shown.some((item) => ids.has(item.id))) return items;
  const result: TranscriptItem[] = [];
  const placed = new Set<string>();
  let next = 0;
  for (const item of shown) {
    if (!ids.has(item.id)) {
      const withdrawnPreview =
        item.kind === 'message' &&
        !!item.message.runId &&
        !!activeRunIds?.has(item.message.runId) &&
        !savedMessageIds?.has(item.id);
      if (!withdrawnPreview && (untilRefetch || !placed.size)) result.push(item);
      continue;
    }
    while (next < items.length && !placed.has(item.id)) {
      const entry = items[next++];
      result.push(entry);
      placed.add(entry.id);
    }
  }
  result.push(...items.slice(next));
  return result.length === items.length ? items : result;
};

export interface LoadedHistoryPage {
  thread: string;
  anchor: string | null;
  revision: string | undefined;
  /** Counts fetches: a refetched page equal to the last keeps its identity, not its fetch. */
  fetch: number;
  page: ConversationHistoryPage;
}

export interface ShownHistory {
  thread: string;
  fetch: number | undefined;
  live: TranscriptItem[];
  items: TranscriptItem[];
}

export const historyErrorMessage = (failure: unknown) =>
  failure instanceof Error ? failure.message : 'Could not load conversation history.';

export const savedHistoryPage = (loaded: LoadedHistoryPage | null, thread: string) =>
  loaded?.thread === thread ? loaded.page : null;

export const displayedHistoryAnchor = (
  loaded: LoadedHistoryPage | null,
  saved: ConversationHistoryPage | null,
  anchor: string | null,
) => (saved && loaded ? loaded.anchor : anchor);

export const isFollowingHistory = (
  displayedAnchor: string | null,
  focusRunId: string | undefined,
  saved: ConversationHistoryPage | null,
) =>
  displayedAnchor === null || (displayedAnchor === `turn-${focusRunId}` && saved?.newer === null);

export const resolveShownHistory = ({
  shown,
  saved,
  live,
  thread,
  loaded,
  revision,
  runs,
  savedMessages,
}: {
  shown: ShownHistory | null;
  saved: ConversationHistoryPage | null;
  live: TranscriptItem[] | null;
  thread: string;
  loaded: LoadedHistoryPage | null;
  revision: string | undefined;
  runs: readonly Run[];
  savedMessages: readonly ChatMessage[];
}): { current: ShownHistory | null; changed: boolean } => {
  if (saved && live && (shown?.live !== live || shown.fetch !== loaded?.fetch)) {
    const previous = shown?.thread === thread ? shown : null;
    // A page fetched before the latest change cannot speak for what left the live data since.
    const refetchPending = loaded?.revision !== revision;
    const untilRefetch = previous?.fetch === loaded?.fetch || refetchPending;
    // Only withdraw a partial preview cleared while no new saved revision is pending and the
    // message is not already saved: at turn finish, `addMessage` saves the reply and bumps
    // `revision` before the run flips to `completed`, so the reply stays until refetch lands.
    const activeRunIds = refetchPending
      ? undefined
      : new Set(runs.filter((run) => run.status === 'running').map((run) => run.id));
    const savedMessageIds = new Set(savedMessages.map((message) => message.id));
    return {
      current: {
        thread,
        fetch: loaded?.fetch,
        live,
        items: keepShownItems(
          previous?.items ?? [],
          live,
          untilRefetch,
          activeRunIds,
          savedMessageIds,
        ),
      },
      changed: true,
    };
  }
  if (!live && shown) return { current: null, changed: true };
  return { current: live ? shown : null, changed: false };
};

export const remoteHistoryResult = ({
  saved,
  current,
  live,
  anchor,
  displayedAnchor,
  following,
  error,
  navigate,
  retry,
}: {
  saved: ConversationHistoryPage | null;
  current: ShownHistory | null;
  live: TranscriptItem[] | null;
  anchor: string | null;
  displayedAnchor: string | null;
  following: boolean;
  error: string;
  navigate: (next: string | null) => void;
  retry: () => void;
}) => {
  const items = live && current ? current.items : (saved?.items ?? []);
  const kept = live ? items.length - live.length : 0;
  // Entries kept on the page; most sit above the newest window, so the page starts before it.
  const start = saved ? saved.start - kept : 0;
  const total = saved ? Math.max(saved.total, saved.start + items.length - kept) : 0;
  return {
    page: {
      ...(saved ?? { start: 0, end: 0, older: null, newer: null, roundIds: [] }),
      start,
      items,
      anchor: displayedAnchor,
      navigate,
      pending: displayedAnchor !== anchor && !error,
      latest: following,
    },
    total,
    loading: saved === null,
    error,
    retry,
  };
};
