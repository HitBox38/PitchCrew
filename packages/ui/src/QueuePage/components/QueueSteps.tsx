import type { ChatRequest, Snapshot, WorkQueueView } from '@pitchcrew/core';
import { deliveryLifecycle } from '@pitchcrew/core/lifecycles';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { requestLabel } from '@/lib/run-labels.ts';
import { queueIdentity } from '@/lib/work-queue.ts';
import { QueueFollowUps } from './QueueFollowUps.tsx';
import { QueueList } from './QueueList.tsx';
import { QueueRequestRow } from './QueueRequestRow.tsx';
export type QueueStepsProps = {
  queue: WorkQueueView;
  data: Snapshot;
  requests?: ChatRequest[];
  recoveredRequestId?: string;
  recoveredTaskId?: string;
};

export const QueueSteps = ({
  queue,
  data,
  requests: items = queue.requests,
  recoveredRequestId,
  recoveredTaskId,
}: QueueStepsProps) => {
  const subject = queueIdentity(queue, data).title;
  const action = useWorkspaceStore((state) => state.action);
  return (
    <div className="queue-requests-list">
      <QueueList
        items={items}
        group={`Requests for ${queue.id}`}
        label={`Steps for ${subject}`}
        labelOf={(request) => requestLabel(request, data)}
        movable={(request) =>
          !request.deliveries.some((d) => deliveryLifecycle.is('engaged', d.status))
        }
        commit={(id, beforeId) => action(`/queue/requests/${id}/order`, 'PUT', { beforeId })}
        render={(request, handle, moves, gutter) => (
          <QueueRequestRow
            request={request}
            handle={handle}
            moves={moves}
            gutter={gutter}
            hideRecovery={request.id === recoveredRequestId}
            queueId={queue.id}
            data={data}
          />
        )}
      />
      <QueueFollowUps
        tasks={queue.tasks}
        queueId={queue.id}
        data={data}
        recoveredTaskId={recoveredTaskId}
      />
    </div>
  );
};
