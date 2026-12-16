import type { Card, Conversation, Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { closedStateSet } from '@/board-stages.ts';
import { executingRuns } from '@/lib/work-queue.ts';
import { stateLabels } from '@/lib/labels.ts';
import { matchesJobQuery } from '@/BoardPage/helpers.ts';
import { conversationRows, type NavigationData } from '@/ConversationNavigation/helpers.ts';
import type { ConversationNavigationRow } from '@/ConversationNavigation/types.ts';

export type ThreadPlacement = 'pinned' | 'unpinned' | 'active' | 'settled' | number;
export interface ThreadRow {
  key: string;
  card?: Card;
  conversations: Conversation[];
  threads: (ConversationNavigationRow & { agents: string })[];
  preferred?: Conversation;
  /** Fallback only for a draft started before the job had a writable thread. */
  messageTarget?: Conversation;
  title: string;
  scope: string;
  detail: string;
  updated: string;
  startedAt?: string;
  /** The agent running the oldest live run, when one is running. */
  runner?: string;
  asks: readonly AttentionItem[];
  unread: boolean;
  working: boolean;
  queued: boolean;
  pinned: boolean;
  settled: boolean;
}

export const writable = (chat: Conversation) => chat.kind !== 'agent_dm' && chat.kind !== 'history';

const preferredChat = (chats: ConversationNavigationRow[], asks: readonly AttentionItem[]) => {
  for (const ask of asks) {
    const owner = chats.find((row) => row.conversation.id === ask.threadId);
    if (owner) return owner.conversation;
  }
  return (
    chats.find((row) => row.working) ??
    chats.find(({ conversation: c }) => !c.archived && c.kind === 'application') ??
    chats.find(({ conversation: c }) => !c.archived && writable(c)) ??
    chats.find((row) => !row.conversation.archived)
  )?.conversation;
};

export const buildThreads = (
  data: NavigationData & Pick<Snapshot, 'cards' | 'queue'>,
  attention: readonly AttentionItem[],
  readAt: Record<string, string>,
): ThreadRow[] => {
  const roles = new Map(data.roles.map((role) => [role.id, role.name]));
  const cards = new Map(
    data.cards.filter((card) => !card.deletedAt).map((card) => [card.id, card]),
  );
  const groups = new Map<string, ConversationNavigationRow[]>();
  const singles: ConversationNavigationRow[] = [];
  const byThread = new Map<string, string>();
  for (const row of conversationRows(data, '', true, readAt)) {
    const { cardId, id, deletedAt } = row.conversation;
    if (deletedAt) continue;
    if (!cardId || !cards.has(cardId)) {
      singles.push(row);
      continue;
    }
    byThread.set(id, cardId);
    const group = groups.get(cardId) ?? [];
    group.push(row);
    groups.set(cardId, group);
  }
  const pending = new Map<string, AttentionItem[]>();
  for (const item of attention) {
    const job = item.cardId ?? byThread.get(item.threadId ?? '');
    const key = job && cards.has(job) ? 'job:' + job : 'chat:' + item.threadId;
    const list = pending.get(key) ?? [];
    list.push(item);
    pending.set(key, list);
  }
  const running = new Map<string, { startedAt: string; roleId: string }>();
  for (const run of executingRuns(data.runs)) {
    const key = run.cardId ? 'job:' + run.cardId : 'chat:' + run.threadId;
    const oldest = running.get(key);
    if (!oldest || oldest.startedAt > run.startedAt)
      running.set(key, { startedAt: run.startedAt, roleId: run.roleId });
  }
  const waitingJobs = new Set(
    data.queue?.queues
      .filter(
        (q) =>
          q.cardId &&
          (q.state === 'ready' || q.state === 'waiting') &&
          (q.tasks.length || q.requests.length),
      )
      .map((q) => q.cardId),
  );
  const rowFor = (chats: ConversationNavigationRow[], card?: Card): ThreadRow => {
    const first = chats[0]?.conversation;
    const key = card ? 'job:' + card.id : 'chat:' + first.id;
    const asks = pending.get(key) ?? [];
    const run = running.get(key);
    const preferred = preferredChat(chats, asks) ?? (card ? undefined : first);
    const messageTarget =
      preferred && (!writable(preferred) || preferred.archived)
        ? preferredChat(
            chats.filter((row) => !row.conversation.archived && writable(row.conversation)),
            asks,
          )
        : preferred;
    const names = first?.participants.map((id) => roles.get(id) ?? id).join(', ');
    return {
      key,
      card,
      preferred,
      messageTarget,
      asks,
      threads: chats.map((item) => ({
        ...item,
        agents: item.conversation.participants.map((id) => roles.get(id) ?? id).join(', '),
      })),
      conversations: chats.map((row) => row.conversation),
      title: card?.title ?? first.title,
      scope:
        card?.company ??
        (first.kind === 'agent_dm'
          ? 'Agent DM'
          : first.kind === 'history'
            ? 'History'
            : names || 'Conversation'),
      detail: card
        ? stateLabels[card.state]
        : !writable(first)
          ? 'Read only'
          : first.kind === 'routine'
            ? 'Routine'
            : first.participants.length > 1
              ? 'Group'
              : 'Direct',
      updated: chats.reduce(
        (last, row) => (row.conversation.updatedAt > last ? row.conversation.updatedAt : last),
        card?.updatedAt ?? '',
      ),
      unread: chats.some((row) => row.unread && !row.conversation.archived),
      startedAt: run?.startedAt,
      runner: run && (roles.get(run.roleId) ?? run.roleId),
      working: running.has(key) || !!card?.owner || chats.some((row) => row.working),
      queued: !!(card && waitingJobs.has(card.id)) || chats.some((row) => row.waiting),
      pinned: chats.some((row) => row.conversation.pinned && !row.conversation.archived),
      settled: card ? closedStateSet.has(card.state) : first.archived,
    };
  };
  return [
    ...Array.from(cards.values(), (card) => rowFor(groups.get(card.id) ?? [], card)),
    ...singles.map((row) => rowFor([row])),
  ].sort((a, b) => b.updated.localeCompare(a.updated) || a.key.localeCompare(b.key));
};

export const shelfNames = ['Pinned', 'Working', 'Active', 'Chats', 'Snoozed', 'Settled'] as const;
export type Shelf = (typeof shelfNames)[number];
export const shelfFor = (
  row: ThreadRow,
  placement: ThreadPlacement | undefined,
  now: number,
  separateWorking = true,
): Shelf => {
  if (placement === 'pinned' || (placement === undefined && row.pinned)) return 'Pinned';
  // A browser run may hold a slot while waiting. Group by the user's next action.
  if (row.asks.length) return 'Active';
  if (row.working) return separateWorking ? 'Working' : 'Active';
  if (row.queued || placement === 'active') return 'Active';
  if (typeof placement === 'number' && placement > now) return 'Snoozed';
  if (placement === 'settled' || row.settled) return 'Settled';
  // Jobs lead the list. Standalone chats wait on their own shelf until they need the user,
  // start working or are moved to Active, so the list never changes with what is open.
  return row.card ? 'Active' : 'Chats';
};

export const searchRows = (
  rows: ThreadRow[],
  data: NavigationData,
  query: string,
  matches: readonly string[],
) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  const hits = new Set(
    conversationRows(data, query, true, {}, matches).map((row) => row.conversation.id),
  );
  return rows.flatMap((row) => {
    if ((row.card && matchesJobQuery(row.card, query)) || row.detail.toLowerCase().includes(needle))
      return [row];
    const preferred = row.conversations.find((chat) => hits.has(chat.id));
    return preferred
      ? [
          {
            ...row,
            preferred,
            threads: row.threads.filter(({ conversation }) => hits.has(conversation.id)),
          },
        ]
      : [];
  });
};
/**
 * Narrow rows to the ones that need the user or carry unread messages. Each row then lists and
 * opens the exact conversations that matched, so the click lands where the filter pointed.
 */
export const narrowRows = (rows: ThreadRow[], narrowing: 'Unread' | 'Needs you') =>
  rows.flatMap((row): ThreadRow[] => {
    if (narrowing === 'Needs you') {
      // A search may have left some of the row's threads out. Their asks no longer count, while
      // an ask on the job itself always does. The badge, the threads and the link then agree.
      const shown = new Set(row.threads.map(({ conversation }) => conversation.id));
      const asks = row.asks.filter(
        (ask) =>
          !ask.threadId ||
          shown.has(ask.threadId) ||
          !row.conversations.some(({ id }) => id === ask.threadId),
      );
      if (!asks.length) return [];
      const asked = row.threads.filter(({ conversation }) =>
        asks.some((ask) => ask.threadId === conversation.id),
      );
      if (!asked.length) return [{ ...row, asks }];
      return [
        { ...row, asks, threads: asked, preferred: preferredChat(asked, asks) ?? row.preferred },
      ];
    }
    const threads = row.threads.filter((item) => item.unread && !item.conversation.archived);
    if (!threads.length) return [];
    return [{ ...row, threads, preferred: threads[0].conversation }];
  });

export const threadTime = (date: string, now: number) => {
  const minutes = Math.floor((now - Date.parse(date)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h';
  return Math.floor(minutes / 1440) + 'd';
};
