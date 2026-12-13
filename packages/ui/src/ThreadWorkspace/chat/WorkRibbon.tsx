import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Run } from '@pitchcrew/core';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { activityPreview, blockedSteps } from '@/ChatTurn/activity-summary.ts';
import { ActivityEntries } from '@/ChatTurn/components/ActivityEntries.tsx';
import { RunFailure } from '@/ChatTurn/components/RunFailure.tsx';
import { RunLabel } from './RunLabel.tsx';
import { runModel, turnTriggerPresentation } from '@/ChatTurn/helpers.ts';
import { useRunWait } from '@/ChatTurn/hooks/useRunWait.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { usePendingWork } from './usePendingWork.ts';
import { questionAnswered } from '@/lib/question-wait.ts';

type RibbonProps = { run: Run; name: string; replying: boolean };

export const WorkRibbon = ({ run, name, replying }: RibbonProps) => {
  const active = run.status === 'running';
  const [expanded, setExpanded] = useState({ active, open: false });
  const open = expanded.active === active && expanded.open;
  const models = useWorkspaceStore(
    (state) => state.data?.runtimes.find((runtime) => runtime.id === run.runtime)?.models,
  );
  const answered = useWorkspaceStore((state) => questionAnswered(run.id, state.data?.userInputs));
  const paused = usePendingWork(run);
  const wait = useRunWait(run);
  const work = turnTriggerPresentation(run, { ...wait, answered, replying });
  const steps = run.activity ?? [];
  const waiting = blockedSteps(steps, wait.blocked);
  const preview = wait.approval ? [] : activityPreview(run, wait.waiting);
  const recent =
    wait.approval && !open
      ? steps.filter((step) => step.kind === 'tool' && !waiting.has(step.id)).slice(-3)
      : [];
  const model = runModel(run, models);
  return (
    <section
      className="tc-run"
      id={`run-${run.id}`}
      tabIndex={-1}
      aria-label={`${name} turn activity`}
    >
      <Collapsible open={open} onOpenChange={(value) => setExpanded({ active, open: value })}>
        <div className="tc-ribbon">
          <CollapsibleTrigger className="tc-run-trigger" title={`${name} · ${model}`}>
            {work.status !== 'completed' ? <StatusBead status={work.status} /> : null}
            <RunLabel
              run={run}
              name={name}
              label={wait.approval ? 'Awaiting approval' : work.label}
              showDuration={work.showDuration}
            />
            <span className={work.summary ? 'tc-summary' : 'sr-only'} data-failed={work.failed}>
              <span className="sr-only">{open ? 'Hide' : 'Show'} </span>Activity
            </span>
            <ChevronRight size={13} aria-hidden="true" />
          </CollapsibleTrigger>
        </div>
        {recent.length > 0 && (
          <ul aria-label="Recent activity" className="tc-recent">
            {recent.map((step) => (
              <li key={step.id}>{step.label}</li>
            ))}
          </ul>
        )}
        {wait.approval?.reason && (
          <blockquote className="tc-run-reason">{wait.approval.reason}</blockquote>
        )}
        {paused && (
          <p className="tc-run-reason">
            Your answer will put {name}’s {paused} back in the queue.
          </p>
        )}
        {open && work.waitText ? <p className="tc-wait">{work.waitText}</p> : null}
        <CollapsibleContent className="tc-run-steps">
          <p>
            {name} · {model}
            {work.summary ? ` · Run activity · ${work.summary}` : ''}
          </p>
          <ActivityEntries entries={steps} waiting={waiting} />
          {run.activityTruncated ? <p>Showing up to 80 activity entries.</p> : null}
        </CollapsibleContent>
      </Collapsible>
      {!open && preview.length ? (
        <div className="tc-run-preview">
          <ActivityEntries entries={preview} waiting={waiting} />
        </div>
      ) : null}
      {run.status === 'failed' && run.message ? <RunFailure run={run} /> : null}
    </section>
  );
};
