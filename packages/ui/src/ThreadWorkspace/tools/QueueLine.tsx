import { useState, type ReactNode } from 'react';
import { ChevronUp } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { QueueLineActions } from './QueueLineActions.tsx';
import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { QueueIdentity } from '@/QueuePage/components/QueueIdentity.tsx';
import { QueueRunningContextMenu } from '@/QueuePage/components/QueueRunningContextMenu.tsx';
import { QueueSteps } from '@/QueuePage/components/QueueSteps.tsx';
import type { QueueMoves, QueueWorkingEntry, QueueNeedsEntry } from '@/QueuePage/types.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import { queueIdentity } from '@/lib/work-queue.ts';
import { useQueueActions } from '@/hooks/useQueueActions.ts';
import { QueueRun } from '@/QueuePage/components/QueueRun.tsx';

type Props = {
  queue: WorkQueueView;
  data: Snapshot;
  note: string;
  handle?: ReactNode;
  moves?: QueueMoves;
  live?: QueueWorkingEntry;
  blocked?: QueueNeedsEntry;
  requests?: AttentionItem[];
};

export const QueueLine = ({ queue, data, note, handle, moves, live, blocked, requests }: Props) => {
  const model = useQueueActions(queue, blocked?.answerThreadId);
  const subject = queueIdentity(queue, data).title;
  const tone = requests?.length ? (blocked?.tone ?? 'ochre') : live ? 'plum' : undefined;
  const [expanded, setExpanded] = useState(false);
  const entries = live?.afterRequests ?? queue.requests;
  const steps = entries.length + queue.tasks.length;
  const runs = live?.runs.length;
  const count = steps ? steps + ' queued ' + (steps === 1 ? 'step' : 'steps') : '';
  const details = runs ? (steps ? 'run and steps' : 'run details') : count;
  const row = (
    <article className="queue-card tw-queue-line" aria-label={queue.title}>
      <div className="queue-card-heading">
        {handle}
        <QueueIdentity
          queue={queue}
          data={data}
          note={note}
          tone={tone}
          live={!!live?.runs.length}
        />
        <QueueLineActions
          {...{ model, subject, queue, moves, requests, details, expanded }}
          toggle={() => setExpanded(!expanded)}
          live={!!live}
        />
      </div>
      {expanded && details && (
        <div className="tw-queue-detail">
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => {
              event.currentTarget
                .closest('article')
                ?.querySelector<HTMLButtonElement>('.queue-menu-trigger')
                ?.focus();
              setExpanded(false);
            }}
            aria-label={'Hide details for ' + subject}
          >
            <ChevronUp />
            Hide details
          </Button>
          {live && live.runs.length > 0 && (
            <ul className="queue-agent-runs">
              {live.runs.map((run) => (
                <QueueRun key={run.id} run={run} data={data} subject={subject} />
              ))}
            </ul>
          )}
          {steps > 0 && (
            <QueueSteps
              queue={queue}
              data={data}
              requests={entries}
              recoveredRequestId={blocked?.failedRequest?.id}
              recoveredTaskId={blocked?.failedTask?.id}
            />
          )}
        </div>
      )}
    </article>
  );
  return live ? (
    <QueueRunningContextMenu queue={queue} model={model}>
      {row}
    </QueueRunningContextMenu>
  ) : (
    row
  );
};
