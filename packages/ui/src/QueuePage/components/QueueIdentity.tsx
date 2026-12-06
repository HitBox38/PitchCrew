import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { queueIdentity } from '@/lib/work-queue.ts';

/** Company and role (or conversation), with a single status bead following bead law. */
export const QueueIdentity = ({
  queue,
  data,
  tone,
  live = false,
  note,
}: {
  queue: WorkQueueView;
  data: Snapshot;
  tone?: 'plum' | 'ochre' | 'rose';
  live?: boolean;
  note?: string;
}) => {
  const identity = queueIdentity(queue, data);
  return (
    <div className="queue-identity">
      <span
        className="clay-bead"
        data-size="sm"
        data-tone={tone}
        data-empty={tone ? undefined : ''}
        data-live={live ? '' : undefined}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <h3 aria-label={queue.title}>{identity.title}</h3>
        <p className="queue-identity-sub">
          <span>{identity.subtitle}</span>
          {note ? (
            <span className="queue-identity-note" data-tone={tone}>
              {note}
            </span>
          ) : null}
        </p>
      </div>
    </div>
  );
};
