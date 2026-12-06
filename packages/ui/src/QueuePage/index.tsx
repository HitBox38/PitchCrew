import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { WorkspaceHeaderFact, WorkspaceHeaderPrimary } from '@/App/components/WorkspacePage.tsx';
import { classifyQueues } from './classify.ts';
import { QueueCapacity } from './components/QueueCapacity.tsx';
import { AddQueueAction } from './components/AddQueueAction.tsx';
import { QueueSlotSummary } from './components/QueueSlotSummary.tsx';
import { QueueNeedsSection } from './components/QueueNeedsSection.tsx';
import { QueueWorking } from './components/QueueWorking.tsx';
import { QueueUpNext } from './components/QueueUpNext.tsx';
import { QueuePausedSection } from './components/QueuePausedSection.tsx';

/** What needs your action, what fills the workspace slots, what starts next and what is paused. */
export const QueuePage = () => {
  const data = useWorkspaceStore((s) => s.data);
  const queue = data?.queue;
  if (!data || !queue) return null;
  const { working, needsYou, upNext, paused, activeAgents } = classifyQueues(data);
  const empty = !queue.queues.length && !queue.background;
  return (
    <section className="queue-page" aria-label="Workspace queue">
      <WorkspaceHeaderFact>
        <QueueCapacity queue={queue} />
      </WorkspaceHeaderFact>
      <WorkspaceHeaderPrimary>
        <AddQueueAction data={data} />
      </WorkspaceHeaderPrimary>
      <div className="queue-work-area">
        {empty ? (
          <p className="ui-empty">No work queued. Add an action or start from a job.</p>
        ) : (
          <>
            <QueueSlotSummary queue={queue} />
            <QueueNeedsSection items={needsYou} data={data} />
            <QueueWorking working={working} agents={activeAgents} data={data} />
            <QueueUpNext items={upNext} data={data} />
            <QueuePausedSection items={paused} data={data} />
          </>
        )}
      </div>
    </section>
  );
};
