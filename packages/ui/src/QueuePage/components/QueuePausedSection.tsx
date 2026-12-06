import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { QueuePausedCard } from './QueuePausedCard.tsx';
import { QueueSection } from './QueueSection.tsx';

/** Quiet bottom tray for manually paused queues and passive checks; no workspace drag grips. */
export const QueuePausedSection = ({ items, data }: { items: WorkQueueView[]; data: Snapshot }) => {
  if (!items.length) return null;
  return (
    <QueueSection title="Paused" count={items.length} empty="">
      <div className="queue-stack ui-tray">
        {items.map((queue) => (
          <QueuePausedCard key={queue.id} queue={queue} data={data} />
        ))}
      </div>
    </QueueSection>
  );
};
