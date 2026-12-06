import type { WorkspaceQueue } from '@pitchcrew/core';
import { slotSummaryParts } from '../helpers.ts';

/** Shown only when background routines or a lowered limit need explaining beyond the title fact. */
export const QueueSlotSummary = ({ queue }: { queue: WorkspaceQueue }) => {
  const parts = slotSummaryParts(queue);
  if (!parts) return null;
  return (
    <div className="queue-slot-summary">
      <p className="queue-background-note">
        <span className="clay-bead" data-size="sm" data-tone="plum" aria-hidden="true" />
        <span>{parts.lead}</span>
        {parts.tail ? <span className="queue-slot-tail">{parts.tail}</span> : null}
      </p>
    </div>
  );
};
