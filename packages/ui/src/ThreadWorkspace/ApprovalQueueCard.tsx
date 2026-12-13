import type { Snapshot } from '@pitchcrew/core';
import { Link } from '@tanstack/react-router';
import { buttonVariants } from '@pitchcrew/design-system/button';
import { QueueIdentity } from '@/QueuePage/components/QueueIdentity.tsx';
import { QueueCardRequests } from '@/QueuePage/components/QueueCardRequests.tsx';
import { QueueRunningMenu } from '@/QueuePage/components/QueueRunningMenu.tsx';
import { QueueRunningContextMenu } from '@/QueuePage/components/QueueRunningContextMenu.tsx';
import { QueueRun } from '@/QueuePage/components/QueueRun.tsx';
import { attentionAsk } from '@/lib/attention-labels.ts';
import { roleName } from '@/lib/run-labels.ts';
import { queueIdentity } from '@/lib/work-queue.ts';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import type { ApprovalQueue } from './queue-state.ts';

export const ApprovalQueueCard = ({ entry, data }: { entry: ApprovalQueue; data: Snapshot }) => {
  const { queue, approvals, runs, afterRequests } = entry;
  const model = useQueueActions(queue);
  const subject = queueIdentity(queue, data).title;
  return (
    <QueueRunningContextMenu queue={queue} model={model}>
      <article
        className="queue-card"
        data-state="waiting"
        data-tone="ochre"
        aria-label={queue.title}
      >
        <div className="queue-card-heading">
          <QueueIdentity
            queue={queue}
            data={data}
            tone="ochre"
            note={
              queue.paused
                ? 'Awaiting approval · Holding a slot · Will pause'
                : 'Awaiting approval · Holding a slot'
            }
          />
          <QueueRunningMenu queue={queue} model={model} />
        </div>
        {approvals.map((item) => (
          <div className="tw-review-row" key={item.key}>
            <span>
              {roleName(data, item.roleId)} · {attentionAsk(item, data)}
            </span>
            <Link
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
              to="/"
              search={{ item: item.key }}
              aria-label={'Review approval for ' + subject}
            >
              Review
            </Link>
          </div>
        ))}
        {runs.length > 0 && (
          <ul className="queue-agent-runs" aria-label="Other agents working in this queue">
            {runs.map((run) => (
              <QueueRun key={run.id} run={run} data={data} subject={subject} />
            ))}
          </ul>
        )}
        <QueueCardRequests queue={queue} data={data} requests={afterRequests} running />
      </article>
    </QueueRunningContextMenu>
  );
};
