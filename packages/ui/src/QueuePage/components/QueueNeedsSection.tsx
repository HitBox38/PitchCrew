import type { Snapshot } from '@pitchcrew/core';
import { QueueNeedsCard } from './QueueNeedsCard.tsx';
import { QueueSection } from './QueueSection.tsx';
import type { QueueNeedsEntry } from '../types.ts';

/** Conditional triage tray at the top of Queue; takes zero height when nothing needs you. */
export const QueueNeedsSection = ({
  items,
  data,
}: {
  items: QueueNeedsEntry[];
  data: Snapshot;
}) => {
  if (!items.length) return null;
  return (
    <QueueSection title="Needs you" count={items.length} empty="">
      <div className="queue-stack ui-tray">
        {items.map((entry) => (
          <QueueNeedsCard key={entry.queue.id} entry={entry} data={data} />
        ))}
      </div>
    </QueueSection>
  );
};
