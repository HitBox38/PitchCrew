import { queueRuntimeOverride } from '../helpers.ts';
import { QueueChatRuntime } from './QueueChatRuntime.tsx';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import type { ReactNode } from 'react';
import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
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
  const override = queueRuntimeOverride(queue, data);
  const setRoleId = useWorkspaceStore((state) => state.setRoleId);
  const { open, command, working, resumeBlocked } = useQueueActions(queue, answerThreadId);
  return (
    <div className="queue-card-heading">
      {handle}
      <QueueIdentity queue={queue} data={data} />
      <div className="queue-row-actions">
        <Button
          variant="ghost"
          size="sm"
          disabled={working || resumeBlocked}
          title={queue.pauseKind === 'limit' ? queue.reason : undefined}
          onClick={() => command(queue.paused ? 'resume' : 'pause')}
        >
          {queue.paused ? 'Resume' : 'Pause'}
        </Button>
        {queue.pauseKind === 'limit' && queue.limitRoleId ? (
          override ? (
            <QueueChatRuntime
              key={override.id}
              thread={override}
              roleId={queue.limitRoleId}
              data={data}
            />
          ) : (
            <Button variant="outline" size="sm" onClick={() => setRoleId(queue.limitRoleId!)}>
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
