import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import type { ThreadRow } from '../threads.ts';

const labels: Partial<Record<AttentionItem['kind'], string>> = {
  question: 'Question',
  brief: 'Brief',
  tracking: 'Confirm',
  verify: 'Verify',
};

export const askLabel = (ask: AttentionItem) =>
  ask.tone === 'rose'
    ? 'Failed'
    : ask.kind === 'browser' || (ask.kind === 'packet' && ask.stage === 'approve')
      ? 'Approval'
      : (labels[ask.kind] ?? 'Needs you');

/**
 * Attention arrives ranked, and a row opens its first item's thread. The badge names that same
 * item, so the label, the order and the destination always agree. Rose stays for failed work.
 */
export const askStatus = (asks: readonly AttentionItem[]) => {
  const [first] = asks;
  if (!first) return undefined;
  return {
    label: askLabel(first),
    failed: first.tone === 'rose',
    more: asks.length - 1,
    summary: [...new Set(asks.map(askLabel))].join(', '),
  };
};

/** What a folded shelf still owes the user: how many rows wait on them, and unread news. */
export const shelfSummary = (rows: readonly ThreadRow[]) => {
  let waiting = 0;
  let failed = false;
  let unread = false;
  for (const row of rows) {
    if (row.asks.length) waiting += 1;
    failed ||= row.asks[0]?.tone === 'rose';
    unread ||= row.unread;
  }
  return { waiting, failed, unread };
};

/** Mark every unread conversation on a row as read, as opening each one would. */
export const markRowRead = (row: ThreadRow) => {
  const at = new Date().toISOString();
  const { markRead } = useChatPreferenceStore.getState();
  for (const item of row.threads) if (item.unread) markRead(item.conversation.id, at);
};
