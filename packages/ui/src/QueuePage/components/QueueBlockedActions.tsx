import type { WorkQueueView } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';

/** Shortlist + Open brief / Open job / Open chat actions for a blocked Needs you queue. */
export const QueueBlockedActions = ({
  queue,
  canShortlist,
  briefHold,
  working,
  open,
}: {
  queue: WorkQueueView;
  canShortlist?: boolean;
  briefHold?: boolean;
  working: boolean;
  open: () => void;
}) => {
  const act = useWorkspaceStore((state) => state.act);
  const moving = useJobRequestPending(
    (path) => Boolean(queue.cardId) && path === `/cards/${queue.cardId}/move`,
  );
  const label = briefHold ? 'Open brief' : queue.cardId ? 'Open job' : 'Open chat';
  return (
    <>
      {canShortlist && queue.cardId ? (
        <Button
          variant="outline"
          size="sm"
          disabled={working || moving}
          onClick={() =>
            act(`/cards/${queue.cardId}/move`, 'POST', { state: 'shortlisted' }, 'Shortlisted')
          }
        >
          Shortlist
        </Button>
      ) : null}
      <Button variant={canShortlist ? 'ghost' : 'outline'} size="sm" onClick={open}>
        {label}
      </Button>
    </>
  );
};
