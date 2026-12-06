import type { ConversationNavigationRow } from './types.ts';
export const conversationPreview = (row: ConversationNavigationRow) => {
  if (row.failed) return 'A message failed · retry or remove it';
  if (row.waitingForUser) return 'Waiting for you';
  if (row.working) return 'Working…';
  if (row.waiting) return 'Waiting for an agent';
  return row.preview;
};

export type ConversationStatusIndicator =
  | { kind: 'bead'; status: 'running' | 'failed' | 'waiting' | 'queued'; label: string }
  | { kind: 'unread' }
  | null;

export const conversationStatusIndicator = (
  row: ConversationNavigationRow,
  selected: boolean,
): ConversationStatusIndicator => {
  if (row.working) return { kind: 'bead', status: 'running', label: 'Working' };
  if (row.failed) return { kind: 'bead', status: 'failed', label: 'Message failed' };
  if (row.waitingForUser) return { kind: 'bead', status: 'waiting', label: 'Waiting for you' };
  if (row.waiting) return { kind: 'bead', status: 'queued', label: 'Waiting' };
  if (row.unread && !selected) return { kind: 'unread' };
  return null;
};
