import { questionAnswered } from '@/lib/question-wait.ts';
import type { Run } from '@pitchcrew/core';
import {
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@pitchcrew/design-system/trace';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { TurnDuration } from './TurnDuration.tsx';
import { turnTriggerPresentation } from '../helpers.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useRunWait } from '../hooks/useRunWait.ts';

export const TurnActivityTrigger = ({
  run,
  open,
  replying = false,
}: {
  run: Run;
  open: boolean;
  replying?: boolean;
}) => {
  const answered = useWorkspaceStore((state) => questionAnswered(run.id, state.data?.userInputs));
  // Waiting on the user (a browser request, or a page they hold): the turn says so, not "Working".
  const { approval, held, waiting } = useRunWait(run);
  const trigger = turnTriggerPresentation(run, { answered, approval, held, waiting, replying });
  const lineStatus =
    trigger.status === 'running' ? 'running' : trigger.status === 'failed' ? 'error' : undefined;
  return (
    <TraceCollapsibleTrigger className="chat-turn-disclosure" data-status={trigger.status}>
      <TraceLine status={lineStatus} className="chat-turn-line">
        <TraceIcon>
          <StatusBead status={trigger.status} />
        </TraceIcon>
        <TraceTitle title={trigger.label}>{trigger.label}</TraceTitle>
        {trigger.waitText !== null ? (
          <span className="chat-turn-wait truncate">{trigger.waitText}</span>
        ) : null}
        {trigger.showDuration || trigger.summary ? (
          <TraceDescription className="chat-turn-counts tabular-nums" data-failed={trigger.failed}>
            {trigger.showDuration ? (
              <TurnDuration
                runId={run.id}
                startedAt={run.startedAt}
                finishedAt={run.finishedAt}
                active={run.status === 'running'}
              />
            ) : null}
            {trigger.summary ? <span>{trigger.summary}</span> : null}
          </TraceDescription>
        ) : null}
      </TraceLine>
      <span className="sr-only">{open ? 'Hide activity' : 'Show activity'}</span>
    </TraceCollapsibleTrigger>
  );
};
