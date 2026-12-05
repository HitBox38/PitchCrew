import { Pin, Archive } from 'lucide-react';
import type { ConversationNavigationRow } from '../types.ts';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { conversationStatusIndicator } from '../presentation.ts';

export const ConversationStatus = ({
  row,
  selected,
}: {
  row: ConversationNavigationRow;
  selected: boolean;
}) => {
  const { pinned, archived } = row.conversation;
  const indicator = conversationStatusIndicator(row, selected);
  return (
    <span className="conversation-link-status">
      {pinned ? <Pin size={10} aria-label="Pinned" /> : null}
      {archived ? <Archive size={10} aria-label="Archived" /> : null}
      {indicator?.kind === 'bead' ? (
        <StatusBead status={indicator.status} label={indicator.label} />
      ) : null}
      {indicator?.kind === 'unread' ? (
        <>
          <span className="clay-bead" data-size="sm" data-tone="teal" aria-hidden="true" />
          <span className="sr-only">Unread</span>
        </>
      ) : null}
    </span>
  );
};
