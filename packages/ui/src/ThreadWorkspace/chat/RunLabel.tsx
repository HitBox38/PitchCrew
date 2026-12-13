import type { Run } from '@pitchcrew/core';
import { TurnDuration } from '@/ChatTurn/components/TurnDuration.tsx';
import { timedRun } from './entries.ts';

type Props = { run: Run; name: string; label?: string; showDuration?: boolean };
const outcomes = {
  completed: 'Worked',
  failed: 'Run failed',
  cancelled: 'Stopped',
  running: 'In progress',
  waiting: 'Waiting',
} as const;

export const RunLabel = ({ run, name, label = outcomes[run.status], showDuration }: Props) => {
  const active = run.status === 'running';
  const timed = (showDuration ?? !active) && timedRun(run);
  if (
    run.status === 'completed' &&
    run.finishedAt &&
    timed &&
    Date.parse(run.finishedAt) - Date.parse(run.startedAt) < 1000
  )
    return <strong>{name}</strong>;
  return (
    <>
      <strong>{name}</strong>
      <span aria-hidden="true">·</span>
      <span className="tc-phase">{label === 'Worked' && timed ? 'Worked for' : label}</span>
      {timed ? (
        <TurnDuration
          runId={run.id}
          startedAt={run.startedAt}
          finishedAt={run.finishedAt}
          active={active}
        />
      ) : null}
    </>
  );
};
