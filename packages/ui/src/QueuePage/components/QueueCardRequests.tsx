import { deliveryLifecycle } from '@pitchcrew/core/lifecycles';
import type { ChatRequest, Snapshot, WorkQueueView } from '@pitchcrew/core';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@pitchcrew/design-system/accordion';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { requestLabel } from '@/lib/run-labels.ts';
import { queueIdentity } from '@/lib/work-queue.ts';
import { isSingleEditable, queueRequestHeading } from '../helpers.ts';
import { AddQueueAction } from './AddQueueAction.tsx';
import { QueueFollowUps } from './QueueFollowUps.tsx';
import { QueueList } from './QueueList.tsx';
import { QueueRequestRow } from './QueueRequestRow.tsx';

type Props = {
  queue: WorkQueueView;
  data: Snapshot;
  requests?: ChatRequest[];
  running?: boolean;
  previewed?: boolean;
  recoveredRequestId?: string;
  recoveredTaskId?: string;
};

/** Collapsed step disclosure beside a direct Add action button on job queues. */
export const QueueCardRequests = ({
  queue,
  data,
  requests,
  running = false,
  previewed = false,
  recoveredRequestId,
  recoveredTaskId,
}: Props) => {
  const action = useWorkspaceStore((state) => state.action);
  const items = requests ?? queue.requests;
  const hasSteps = items.length > 0 || queue.tasks.length > 0;
  if (!hasSteps && !queue.cardId) return null;
  const addButton = queue.cardId ? <AddQueueAction data={data} cardId={queue.cardId} /> : null;
  if (!hasSteps) {
    return (
      <div className="queue-card-footer" data-empty="">
        {addButton}
      </div>
    );
  }
  const editable = isSingleEditable(items, queue.tasks.length);
  const heading = queueRequestHeading(
    items.length,
    queue.tasks.length,
    running,
    previewed,
    editable,
  );
  const subject = queueIdentity(queue, data).title;
  return (
    <Accordion defaultValue={[]}>
      <AccordionItem value="requests">
        <div className="queue-card-footer">
          <AccordionTrigger>{heading}</AccordionTrigger>
          {addButton}
        </div>
        <AccordionContent keepMounted className="queue-requests">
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
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
