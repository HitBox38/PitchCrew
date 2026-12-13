import type { Snapshot } from '@pitchcrew/core';
import type { ConversationNavigationRow } from './types.ts';
export type NavigationData = Pick<
  Snapshot,
  'roles' | 'messages' | 'runs' | 'chatRequests' | 'conversations' | 'messageHistory' | 'userInputs'
>;
export const conversationRows = (
  data: NavigationData,
  query: string,
  includeArchived: boolean,
  readAt: Record<string, string>,
  historyMatches: readonly string[] = [],
): ConversationNavigationRow[] => {
  const needle = query.trim().toLowerCase();
  const roles = new Map(data.roles.map((role) => [role.id, role.name]));
  const messages = new Map<string, { preview: string; unread: boolean }>();
  const matchingThreads = new Set(historyMatches);
  for (const message of data.messages) {
    if (
      needle &&
      `${message.content} ${message.attachments?.map((file) => file.name).join(' ') ?? ''}`
        .toLowerCase()
        .includes(needle)
    )
      matchingThreads.add(message.threadId);
    const previous = messages.get(message.threadId);
    messages.set(message.threadId, {
      preview: `${message.from === 'user' ? 'You: ' : ''}${message.content || 'Attachment'}`,
      unread:
        !!previous?.unread ||
        (message.from !== 'user' && message.createdAt > (readAt[message.threadId] ?? '')),
    });
  }
  const working = new Set(
    data.runs.filter((run) => run.status === 'running').map((run) => run.threadId),
  );
  const waiting = new Set(
    data.chatRequests
      ?.filter((request) => request.deliveries.some((delivery) => delivery.status === 'queued'))
      .map((request) => request.threadId),
  );
  const paused = new Set(
    data.chatRequests
      ?.filter((request) => request.deliveries.some((delivery) => delivery.status === 'paused'))
      .map((request) => request.threadId),
  );
  const failed = new Set(
    data.chatRequests
      ?.filter((request) => request.deliveries.some((delivery) => delivery.status === 'failed'))
      .map((request) => request.threadId),
  );
  return (data.conversations ?? [])
    .filter(
      (item) =>
        (includeArchived || !item.archived) &&
        (!needle ||
          matchingThreads.has(item.id) ||
          `${item.title} ${item.participants.map((id) => roles.get(id) ?? id).join(' ')}`
            .toLowerCase()
            .includes(needle)),
    )
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
    .map((conversation) => ({
      conversation,
      preview:
        messages.get(conversation.id)?.preview ??
        (conversation.kind === 'agent_dm'
          ? 'Agent collaboration · read-only'
          : conversation.kind === 'history'
            ? 'Previous crew messages · read-only'
            : 'Start a conversation'),
      unread: data.messageHistory
        ? (data.messageHistory.threads[conversation.id]?.incomingAt ?? '') >
          (readAt[conversation.id] ?? '')
        : (messages.get(conversation.id)?.unread ?? false),
      working: working.has(conversation.id),
      waiting: waiting.has(conversation.id),
      failed: failed.has(conversation.id),
      waitingForUser:
        paused.has(conversation.id) ||
        (data.userInputs?.some((q) => q.threadId === conversation.id && q.status === 'pending') ??
          false),
    }));
};

/** A role's own preserved chat (“Scout chat”): direct, with only that agent, under its role ID. */
const isAgentChat = ({ id, kind, participants }: ConversationNavigationRow['conversation']) =>
  kind === 'direct' && participants.length === 1 && participants[0] === id;

/**
 * Splits the Chats list: archived chats in Archived, unpinned agent chats in Agent chats, read-only
 * agent DMs and crew history in their own groups, and everything else (pinned first, as sorted) in
 * the main list.
 */
export const chatGroups = (rows: ConversationNavigationRow[]) => {
  const groups = {
    main: [] as ConversationNavigationRow[],
    agents: [] as ConversationNavigationRow[],
    dms: [] as ConversationNavigationRow[],
    history: [] as ConversationNavigationRow[],
    archived: [] as ConversationNavigationRow[],
  };
  for (const row of rows) {
    const { archived, kind, pinned } = row.conversation;
    if (archived) groups.archived.push(row);
    else if (kind === 'agent_dm') groups.dms.push(row);
    else if (kind === 'history') groups.history.push(row);
    else if (!pinned && isAgentChat(row.conversation)) groups.agents.push(row);
    else groups.main.push(row);
  }
  return groups;
};

/** The most pressing state inside a folded group, shown on its heading so nothing hides there. */
export const groupAttention = (rows: ConversationNavigationRow[]) =>
  rows.some((row) => row.failed)
    ? ('failed' as const)
    : rows.some((row) => row.waitingForUser)
      ? ('waiting' as const)
      : rows.some((row) => row.working)
        ? ('running' as const)
        : rows.some((row) => row.unread)
          ? ('unread' as const)
          : undefined;
