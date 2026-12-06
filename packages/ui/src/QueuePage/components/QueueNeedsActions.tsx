import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { QueueBlockedActions } from './QueueBlockedActions.tsx';
import { QueueLimitActions } from './QueueLimitActions.tsx';
import { QueueNeedsRecovery } from './QueueNeedsRecovery.tsx';
import { QueueOrderMenu } from './QueueOrderMenu.tsx';
import { QueueWaitingActions } from './QueueWaitingActions.tsx';
import type { QueueMoves, QueueNeedsEntry } from '../types.ts';

const emptyMoves: QueueMoves = {};

/** Direct, truthful recovery controls on each Needs you card — never a dead Resume button. */
export const QueueNeedsActions = ({ entry, data }: { entry: QueueNeedsEntry; data: Snapshot }) => {
  const { queue, kind, startBlock, canShortlist, briefHold } = entry;
  const { go } = useWorkspaceNavigation();
  const { open, command, working, resumeBlocked } = useQueueActions(queue, entry.answerThreadId);
  const pause = !queue.paused ? (
    <QueueOrderMenu
      title={queue.title}
      moves={emptyMoves}
      disabled={working}
      onPause={() => command('pause')}
    />
  ) : null;
  if (kind === 'waiting')
    return (
      <QueueWaitingActions
        canResume={queue.paused && !resumeBlocked}
        working={working}
        open={open}
        resume={() => command('resume')}
        pause={pause}
      />
    );
  if (kind === 'failed' || kind === 'interrupted')
    return (
      <div className="queue-row-actions" data-actions="multi">
        <QueueNeedsRecovery
          queueId={queue.id}
          request={entry.failedRequest}
          task={entry.failedTask}
        />
        <Button variant="ghost" size="sm" onClick={open}>
          Open
        </Button>
      </div>
    );
  if (kind === 'limit' && queue.runtimeHold)
    return (
      <div className="queue-row-actions" data-actions="multi">
        <QueueLimitActions hold={queue.runtimeHold} data={data} working={working} />
        <Button variant="ghost" size="sm" onClick={open}>
          Open
        </Button>
      </div>
    );
  if (kind === 'start' && startBlock)
    return (
      <div className="queue-row-actions" data-actions="multi">
        <Button variant="outline" size="sm" onClick={() => go(startBlock.target)}>
          {startBlock.target === 'settings' ? 'Open Settings' : 'Open Crew'}
        </Button>
        <Button variant="ghost" size="sm" onClick={open}>
          Open
        </Button>
        {pause}
      </div>
    );
  return (
    <div className="queue-row-actions" data-actions={canShortlist ? 'multi' : undefined}>
      <QueueBlockedActions
        queue={queue}
        canShortlist={canShortlist}
        briefHold={briefHold}
        working={working}
        open={open}
      />
      {pause}
    </div>
  );
};
