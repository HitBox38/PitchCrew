import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { QueueCardRequests } from './QueueCardRequests.tsx';
import { QueueHeadSummary } from './QueueHeadSummary.tsx';
import { QueueIdentity } from './QueueIdentity.tsx';
import { QueueNeedsActions } from './QueueNeedsActions.tsx';
import type { QueueNeedsEntry, QueueNeedsKind } from '../types.ts';

const kindNotes: Record<QueueNeedsKind, string> = {
  waiting: 'Waiting for your answer',
  failed: 'Failed',
  interrupted: 'Interrupted',
  limit: 'Runtime limit',
  blocked: 'Blocked',
  start: 'Can’t start',
};

export const waitingPauseNote = (queue: WorkQueueView) => {
  if (queue.pauseKind === 'failed') return 'Failed';
  if (queue.pauseKind === 'interrupted') return 'Interrupted';
  if (queue.pauseKind === 'limit' && queue.runtimeHold) return 'Runtime limit';
  return 'Paused';
};

export const QueueNeedsCard = ({ entry, data }: { entry: QueueNeedsEntry; data: Snapshot }) => {
  const { queue, kind, tone, detail, failedRequest, failedTask } = entry;
  const note =
    kind === 'waiting' && queue.paused
      ? `Waiting for your answer · ${waitingPauseNote(queue)}`
      : kindNotes[kind];
  return (
    <article
      className="queue-card"
      data-state={queue.state}
      data-tone={tone}
      aria-label={queue.title}
    >
      <div className="queue-card-heading">
        <QueueIdentity queue={queue} data={data} tone={tone} note={note} />
        <QueueNeedsActions entry={entry} data={data} />
      </div>
      <p className="queue-reason" data-tone={tone}>
        {detail}
      </p>
      {kind === 'start' || kind === 'limit' ? <QueueHeadSummary queue={queue} data={data} /> : null}
      <QueueCardRequests
        queue={queue}
        data={data}
        previewed={kind === 'start' || kind === 'limit'}
        recoveredRequestId={failedRequest?.id}
        recoveredTaskId={failedTask?.id}
      />
    </article>
  );
};
