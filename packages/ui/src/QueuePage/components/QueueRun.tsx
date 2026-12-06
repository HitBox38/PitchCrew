import { Link } from '@tanstack/react-router';
import type { Run, Snapshot } from '@pitchcrew/core';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { runtimeLabel } from '@/lib/labels.ts';
import { runAction, runAgentLabel } from '@/lib/run-labels.ts';
import { withoutSubject } from '@/lib/text.ts';
import { durationLabel, useClock } from '@/lib/time.ts';
import { runActivityLabel } from '@/lib/work-queue.ts';

/** One executing agent: identity, what it is doing, elapsed time, latest public step and link. */
export const QueueRun = ({ run, data, subject }: { run: Run; data: Snapshot; subject: string }) => {
  const now = useClock() * 30_000;
  const name = runAgentLabel(run, data);
  const rawPurpose = withoutSubject(runAction(run, data), subject);
  const step = runActivityLabel(run);
  const hasDistinctPurpose = Boolean(rawPurpose && rawPurpose !== subject && rawPurpose !== 'Chat');
  const headline = hasDistinctPurpose ? rawPurpose : step;
  const subline = hasDistinctPurpose && step && step !== headline ? step : '';
  const elapsed = durationLabel(run.startedAt, now, 'compact');
  return (
    <li className="queue-agent-run">
      <div className="queue-agent-run-head">
        <RoleAvatar agentRole={run.roleId} size="small" />
        <strong className="queue-agent-name">{name}</strong>
        <span className="sr-only">Working</span>
        <span className="sr-only">{runtimeLabel(run.runtime)}</span>
        <span className="queue-agent-action" title={headline}>
          {headline}
        </span>
        {elapsed ? <span className="queue-agent-time">{elapsed}</span> : null}
        {run.threadId ? (
          <Link
            to="/chat/$thread"
            params={{ thread: run.threadId }}
            search={{ run: run.id }}
            className="queue-run-link"
            aria-label={`View ${name} activity`}
          >
            View
          </Link>
        ) : null}
      </div>
      {subline ? (
        <p className="queue-agent-step" title={subline}>
          {subline}
        </p>
      ) : null}
    </li>
  );
};
