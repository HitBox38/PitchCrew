import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { QueueCardRequests } from './QueueCardRequests.tsx';
import { QueueHeadSummary } from './QueueHeadSummary.tsx';
import { QueueIdentity } from './QueueIdentity.tsx';

export const QueuePausedCard = ({ queue, data }: { queue: WorkQueueView; data: Snapshot }) => {
  const { open, command, working, resumeBlocked } = useQueueActions(queue);
  const canResume = queue.paused && !resumeBlocked;
  const note =
    queue.pauseKind === 'user' || (queue.paused && !queue.pauseKind)
      ? 'Paused by you'
      : queue.reason || 'Paused';
  return (
    <article className="queue-card" data-state={queue.state} aria-label={queue.title}>
      <div className="queue-card-heading">
        <QueueIdentity queue={queue} data={data} note={note} />
        <div className="queue-row-actions">
          {canResume ? (
            <Button
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() => command('resume')}
            >
              Resume
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={open}>
            Open
          </Button>
        </div>
      </div>
      <QueueHeadSummary queue={queue} data={data} />
      <QueueCardRequests queue={queue} data={data} previewed />
    </article>
  );
};
