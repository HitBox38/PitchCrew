import { QueueChatRuntime } from './QueueChatRuntime.tsx';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import type { ReactNode } from 'react';
import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { runtimeLabels } from '@/lib/labels.ts';
import { QueueIdentity } from './QueueIdentity.tsx';
import { QueueOrderMenu } from './QueueOrderMenu.tsx';
import type { QueueMoves } from '../types.ts';

export const QueueCardHeading = ({
  queue,
  handle,
  moves,
  answerThreadId,
  data,
}: {
  queue: WorkQueueView;
  handle?: ReactNode;
  moves: QueueMoves;
  answerThreadId?: string;
  data: Snapshot;
}) => {
  const hold = queue.runtimeHold;
  const override = hold?.conversationOverrideId
    ? data.conversations?.find((thread) => thread.id === hold.conversationOverrideId)
    : undefined;
  const setRoleId = useWorkspaceStore((state) => state.setRoleId);
  const act = useWorkspaceStore((state) => state.act);
  const { open, command, working, resumeBlocked } = useQueueActions(queue, answerThreadId);
  return (
    <div className="queue-card-heading">
      {handle}
      <QueueIdentity queue={queue} data={data} />
      <div className="queue-row-actions">
        {hold ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={working}
            title={`Clear the ${runtimeLabels[hold.runtime]} hold across all queues`}
            onClick={() =>
              act(`/runtimes/${hold.runtime}/limit/clear`, 'POST', {}, 'Runtime limit cleared')
            }
          >
            Retry now
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={working || resumeBlocked}
            onClick={() => command(queue.paused ? 'resume' : 'pause')}
          >
            {queue.paused ? 'Resume' : 'Pause'}
          </Button>
        )}
        {hold ? (
          override ? (
            <QueueChatRuntime
              key={`${override.id}:${hold.roleId}`}
              thread={override}
              roleId={hold.roleId}
              data={data}
            />
          ) : (
            <Button variant="outline" size="sm" onClick={() => setRoleId(hold.roleId)}>
              Switch runtime
            </Button>
          )
        ) : null}
        <Button variant="outline" size="sm" onClick={open}>
          {queue.state === 'waiting' ? 'Answer' : 'Open'}
        </Button>
        <QueueOrderMenu title={queue.title} moves={moves} />
      </div>
    </div>
  );
};
