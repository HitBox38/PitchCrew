import type { Snapshot } from '@pitchcrew/core';
import { QueueRunningCard } from './QueueRunningCard.tsx';
import { QueueSection } from './QueueSection.tsx';
import type { QueueWorkingEntry } from '../types.ts';

export const QueueWorking = ({
  working,
  agents,
  data,
}: {
  working: QueueWorkingEntry[];
  agents: number;
  data: Snapshot;
}) => (
  <QueueSection title="Working now" count={working.length} empty="Nothing is running right now.">
    <p className="sr-only">
      {agents} agent runs across {working.length} active queues.
    </p>
    {working.length ? (
      <div className="queue-stack ui-tray">
        {working.map((entry) => (
          <QueueRunningCard key={entry.queue.id} entry={entry} data={data} />
        ))}
      </div>
    ) : null}
  </QueueSection>
);
