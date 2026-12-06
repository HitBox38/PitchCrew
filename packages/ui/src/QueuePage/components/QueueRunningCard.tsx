import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { roleName } from '@/lib/run-labels.ts';
import { queueIdentity } from '@/lib/work-queue.ts';
import { QueueRunningContextMenu } from './QueueRunningContextMenu.tsx';
import { QueueRun } from './QueueRun.tsx';
import { QueueRunningMenu } from './QueueRunningMenu.tsx';
import { QueueCardRequests } from './QueueCardRequests.tsx';
import { QueueIdentity } from './QueueIdentity.tsx';
import type { QueueWorkingEntry } from '../types.ts';

export const QueueRunningCard = ({ entry, data }: { entry: QueueWorkingEntry; data: Snapshot }) => {
  const { queue, runs, reserved, afterRequests } = entry;
  const model = useQueueActions(queue);
  const subject = queueIdentity(queue, data).title;
  const live = runs.length > 0;
  const note = queue.paused
    ? 'Pauses after current work'
    : reserved && !live
      ? `${roleName(data, reserved.roleId)} · Slot reserved for deep review`
      : undefined;
  return (
    <QueueRunningContextMenu queue={queue} model={model}>
      <article className="queue-card" data-state="running" aria-label={queue.title}>
        <div className="queue-running-card-heading">
          <QueueIdentity
            queue={queue}
            data={data}
            tone={live ? 'plum' : undefined}
            live={live}
            note={note}
          />
          <div className="queue-row-actions">
            <Button variant="outline" size="sm" onClick={model.open}>
              Open
            </Button>
            <QueueRunningMenu queue={queue} model={model} />
          </div>
        </div>
        {queue.reason && !queue.paused ? <p className="queue-reason">{queue.reason}</p> : null}
        {live ? (
          <ul className="queue-agent-runs" aria-label="Agents working in this queue">
            {runs.map((run) => (
              <QueueRun key={run.id} run={run} data={data} subject={subject} />
            ))}
          </ul>
        ) : (
          <p className="queue-reason">
            {reserved ? 'Holding slot for the deep review…' : 'Starting the next step…'}
          </p>
        )}
        <QueueCardRequests queue={queue} data={data} requests={afterRequests} running />
      </article>
    </QueueRunningContextMenu>
  );
};
