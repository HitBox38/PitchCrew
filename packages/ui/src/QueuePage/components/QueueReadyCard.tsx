import type { ReactNode } from 'react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { placeLabel } from '../helpers.ts';
import { QueueCardRequests } from './QueueCardRequests.tsx';
import { QueueHeadSummary } from './QueueHeadSummary.tsx';
import { QueueIdentity } from './QueueIdentity.tsx';
import { QueueOrderMenu } from './QueueOrderMenu.tsx';
import type { QueueMoves, QueueReadyEntry } from '../types.ts';

export const QueueReadyCard = ({
  entry,
  data,
  handle,
  moves,
}: {
  entry: QueueReadyEntry;
  data: Snapshot;
  handle?: ReactNode;
  moves: QueueMoves;
}) => {
  const { queue, place } = entry;
  const { open, command, working } = useQueueActions(queue);
  return (
    <article className="queue-card" data-state="ready" aria-label={queue.title}>
      <div className="queue-card-heading" data-movable={handle ? '' : undefined}>
        {handle}
        <QueueIdentity queue={queue} data={data} note={placeLabel(place)} />
        <div className="queue-row-actions">
          <Button variant="outline" size="sm" onClick={open}>
            Open
          </Button>
          <QueueOrderMenu
            title={queue.title}
            moves={moves}
            disabled={working}
            onPause={() => command('pause')}
          />
        </div>
      </div>
      <QueueHeadSummary queue={queue} data={data} />
      <QueueCardRequests queue={queue} data={data} previewed />
    </article>
  );
};
