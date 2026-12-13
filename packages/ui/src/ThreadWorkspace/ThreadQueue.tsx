import { QueueActionScope } from '@/QueuePage/components/QueueActionScope.tsx';
import { returnToPanelControl } from './panel-focus.ts';
import { ListOrdered, X } from 'lucide-react';
import { useThreadFrame } from './context.ts';
import { ThreadIcon } from './ThreadIcon.tsx';
import { AddQueueAction } from '@/QueuePage/components/AddQueueAction.tsx';
import { QueueUpNext } from '@/QueuePage/components/QueueUpNext.tsx';
import { QueueCapacity } from '@/QueuePage/components/QueueCapacity.tsx';
import { QueueSlotSummary } from '@/QueuePage/components/QueueSlotSummary.tsx';
import { QueueWorking } from '@/QueuePage/components/QueueWorking.tsx';
import { QueueNeedsSection } from '@/QueuePage/components/QueueNeedsSection.tsx';
import { QueuePausedSection } from '@/QueuePage/components/QueuePausedSection.tsx';
import { threadQueues } from './queue-state.ts';
import { ApprovalQueueCard } from './ApprovalQueueCard.tsx';

export const ThreadQueue = () => {
  const {
    app: { data, go, attention },
    setQueue,
    card,
    chat,
  } = useThreadFrame();
  // Route changes remove the drawer too. Only an explicit dismissal returns focus.
  const dismiss = () => {
    setQueue(false);
    returnToPanelControl('Queue drawer');
  };
  const queues = threadQueues(data, attention);
  const lane = card ? 'job:' + card.id : chat ? 'conversation:' + chat.id : null;
  const match = (entry: { queue: { id: string } }) => !lane || entry.queue.id === lane;
  const approvals = queues.approvals.filter(match);
  const working = queues.working.filter(match);
  const activeAgents = lane
    ? working.reduce((sum, task) => sum + task.runs.length, 0)
    : queues.activeAgents;
  const upNext = queues.upNext.filter(match);
  const paused = queues.paused.filter((queue) => !lane || queue.id === lane);
  const needsYou = queues.needsYou.filter(match);
  const title = card ? 'Job queue' : chat ? 'Conversation queue' : 'Workspace queue';
  return (
    <QueueActionScope data={data}>
      <section className="tw-queue" aria-label={title + ' drawer'}>
        <header>
          <h2>{title}</h2>
          {!lane && data.queue && <QueueCapacity queue={data.queue} />}
          {!lane && <AddQueueAction data={data} />}
          <ThreadIcon
            label="Open workspace queue"
            icon={ListOrdered}
            onClick={() => {
              setQueue(false);
              go('queue');
            }}
          />
          <ThreadIcon label="Close queue" icon={X} onClick={dismiss} />
        </header>
        <div className="tw-queue-body">
          {!lane && data.queue && <QueueSlotSummary queue={data.queue} />}
          {approvals.map((entry) => (
            <ApprovalQueueCard key={entry.queue.id} {...{ data, entry }} />
          ))}
          {needsYou.length > 0 && <QueueNeedsSection items={needsYou} data={data} />}
          {working.length > 0 && (
            <QueueWorking working={working} agents={activeAgents} data={data} />
          )}
          {!!upNext.length && <QueueUpNext items={upNext} data={data} />}
          {!!paused.length && <QueuePausedSection items={paused} data={data} />}
          {!approvals.length &&
            !working.length &&
            !needsYou.length &&
            !upNext.length &&
            !paused.length &&
            (lane || !data.queue?.background) && (
              <>
                <p className="quiet">No work queued.</p>
                {card && <AddQueueAction data={data} cardId={card.id} />}
              </>
            )}
        </div>
      </section>
    </QueueActionScope>
  );
};
