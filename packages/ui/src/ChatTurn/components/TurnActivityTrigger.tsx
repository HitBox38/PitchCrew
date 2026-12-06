import { questionAnswered } from '@/lib/question-wait.ts';
import type { Run } from '@pitchcrew/core';
import { ChevronRight } from 'lucide-react';
import { CollapsibleTrigger } from '@pitchcrew/design-system/collapsible';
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
  return (
    <CollapsibleTrigger className="chat-turn-disclosure" data-status={trigger.status}>
      <ChevronRight size={14} aria-hidden="true" />
      <StatusBead status={trigger.status} />
      <span className="min-w-0 truncate" title={trigger.label}>
        {trigger.label}
      </span>
      {trigger.waitText !== null ? (
        <span className="chat-turn-wait truncate">{trigger.waitText}</span>
      ) : null}
      {trigger.showDuration ? (
        <TurnDuration
          runId={run.id}
          startedAt={run.startedAt}
          finishedAt={run.finishedAt}
          active={run.status === 'running'}
        />
      ) : null}
      <span className="chat-turn-counts" data-failed={trigger.failed}>
        {trigger.summary}
      </span>
      <span className="sr-only">{open ? 'Hide activity' : 'Show activity'}</span>
    </CollapsibleTrigger>
  );
};
