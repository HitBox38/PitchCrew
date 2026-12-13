import { QueueSteps, type QueueStepsProps } from './QueueSteps.tsx';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@pitchcrew/design-system/accordion';
import { isSingleEditable, queueRequestHeading } from '../helpers.ts';
import { AddQueueAction } from './AddQueueAction.tsx';

type Props = QueueStepsProps & { running?: boolean; previewed?: boolean };
export const QueueCardRequests = ({
  queue,
  data,
  requests,
  running = false,
  previewed = false,
  recoveredRequestId,
  recoveredTaskId,
}: Props) => {
  const items = requests ?? queue.requests;
  const tasks = queue.tasks.length;
  const hasSteps = items.length > 0 || tasks > 0;
  const addButton = queue.cardId ? <AddQueueAction data={data} cardId={queue.cardId} /> : null;
  if (!hasSteps)
    return (
      addButton && (
        <div className="queue-card-footer" data-empty="">
          {addButton}
        </div>
      )
    );
  const editable = isSingleEditable(items, tasks);
  const heading = queueRequestHeading(items.length, tasks, running, previewed, editable);
  return (
    <Accordion defaultValue={[]}>
      <AccordionItem value="requests">
        <div className="queue-card-footer">
          <AccordionTrigger>{heading}</AccordionTrigger>
          {addButton}
        </div>
        <AccordionContent keepMounted className="queue-requests">
          <QueueSteps {...{ queue, data, requests: items, recoveredRequestId, recoveredTaskId }} />
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
