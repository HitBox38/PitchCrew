import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { QueueLimitActions } from './QueueLimitActions.tsx';
import { QueueNeedsRecovery } from './QueueNeedsRecovery.tsx';
import { QueueOrderMenu } from './QueueOrderMenu.tsx';
import type { QueueNeedsEntry } from '../types.ts';

/** Direct, truthful recovery controls on each Needs you card — never a dead Resume button. */
export const QueueNeedsActions = ({ entry, data }: { entry: QueueNeedsEntry; data: Snapshot }) => {
  const { queue, kind, startBlock, canShortlist, briefHold } = entry;
  const act = useWorkspaceStore((state) => state.act);
  const { go } = useWorkspaceNavigation();
  const { open, command, working } = useQueueActions(queue, entry.answerThreadId);
  const moving = useJobRequestPending(
    (path) => Boolean(queue.cardId) && path === `/cards/${queue.cardId}/move`,
  );
  const pauseMenu = !queue.paused ? (
    <QueueOrderMenu
      title={queue.title}
      moves={{}}
      disabled={working}
      onPause={() => command('pause')}
    />
  ) : null;
  if (kind === 'waiting') {
    return (
      <div className="queue-row-actions">
        <Button variant="outline" size="sm" onClick={open}>
          Answer
        </Button>
        {pauseMenu}
      </div>
    );
  }
  if (kind === 'failed' || kind === 'interrupted') {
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
  }
  if (kind === 'limit' && queue.runtimeHold) {
    return (
      <div className="queue-row-actions" data-actions="multi">
        <QueueLimitActions hold={queue.runtimeHold} data={data} working={working} />
        <Button variant="ghost" size="sm" onClick={open}>
          Open
        </Button>
      </div>
    );
  }
  if (kind === 'start' && startBlock) {
    return (
      <div className="queue-row-actions" data-actions="multi">
        <Button variant="outline" size="sm" onClick={() => go(startBlock.target)}>
          {startBlock.target === 'settings' ? 'Open Settings' : 'Open Crew'}
        </Button>
        <Button variant="ghost" size="sm" onClick={open}>
          Open
        </Button>
        {pauseMenu}
      </div>
    );
  }
  const openLabel = briefHold ? 'Open brief' : queue.cardId ? 'Open job' : 'Open chat';
  return (
    <div className="queue-row-actions" data-actions={canShortlist ? 'multi' : undefined}>
      {canShortlist && queue.cardId ? (
        <Button
          variant="outline"
          size="sm"
          disabled={working || moving}
          onClick={() =>
            act(`/cards/${queue.cardId}/move`, 'POST', { state: 'shortlisted' }, 'Shortlisted')
          }
        >
          Shortlist
        </Button>
      ) : null}
      <Button variant={canShortlist ? 'ghost' : 'outline'} size="sm" onClick={open}>
        {openLabel}
      </Button>
      {pauseMenu}
    </div>
  );
};
