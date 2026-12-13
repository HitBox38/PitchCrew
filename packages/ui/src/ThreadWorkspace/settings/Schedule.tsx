import type { Routine } from '@pitchcrew/core';
import { effectiveRoutineContent, jobPostingCheckRoutine } from '@pitchcrew/core/base-routines';
import { Play } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Switch } from '@pitchcrew/design-system/switch';
import { RoutineOutcome } from '@/RoutinesPage/components/RoutineOutcome.tsx';
import { RoutineMenu } from '@/RoutinesPage/components/RoutineMenu.tsx';
import { scheduleLabel } from '@/RoutinesPage/helpers.ts';
import type { useRoutinesPage } from '@/RoutinesPage/hooks/useRoutinesPage.ts';
import {
  nextRunLine,
  routineActivity,
  routineJob,
  routineRunBlock,
  runLimitLabel,
} from '@/RoutinesPage/schedule-preview.ts';
import type { WorkspaceProps } from './types.ts';

type ScheduleProps = Pick<WorkspaceProps, 'data' | 'working'> & {
  routine: Routine;
  controller: ReturnType<typeof useRoutinesPage>;
};

export const routineSummary = ({
  id,
  roleId,
  content,
}: Pick<Routine, 'id' | 'roleId' | 'content'>) =>
  id === jobPostingCheckRoutine.id &&
  effectiveRoutineContent(id, roleId, content) === jobPostingCheckRoutine.content
    ? 'Checks saved links for jobs you haven’t applied to and reports which postings are open, closed or still unverified.'
    : content;

export const Schedule = ({ routine, controller, data, working }: ScheduleProps) => {
  const agent = data.roles.find(({ id }) => id === routine.roleId);
  const run = data.runs.find(({ id }) => id === routine.lastRunId);
  const activity = routineActivity(routine, data);
  const block = routineRunBlock(routine, data, activity);
  const failure = routine.error || (run?.status === 'failed' && run.message);
  const hasOutcome =
    routine.enabled ||
    !routine.nextRunAt ||
    activity ||
    run ||
    routine.error ||
    routine.lastScheduledAt;
  const job = routineJob(routine, data.cards);
  const summary = routineSummary(routine);
  const edit = () => controller.setEditing(routine);
  const starting = controller.runningId === routine.id;
  return (
    <li className="thread-schedule">
      <div className="thread-schedule-info">
        <Button variant="link" data-routine-focus={routine.id} onClick={edit}>
          {routine.name}
        </Button>
        <p className="thread-schedule-prompt" title={summary}>
          {summary}
        </p>
        <p className="thread-schedule-meta">
          {agent?.name ?? routine.roleId}
          {job && ` · ${job}`} · {scheduleLabel(routine)}
          {routine.enabled && routine.nextRunAt ? ` · ${nextRunLine(routine)}` : ''}
          {routine.maxRuns || routine.runCount ? ` · ${runLimitLabel(routine)}` : ''}
        </p>
        {hasOutcome && (
          <RoutineOutcome routine={routine} role={agent} lastRun={run} activity={activity} />
        )}
        {failure && <p className="form-error">{failure}</p>}
      </div>
      <div className="thread-pref-tools">
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={working || starting || Boolean(block)}
          title={block || `Run ${routine.name} now`}
          aria-label={starting ? 'Starting…' : `Run ${routine.name} now`}
          onClick={() => void controller.runNow(routine)}
        >
          <Play />
        </Button>
        <Switch
          checked={routine.enabled}
          disabled={working || !routine.nextRunAt}
          aria-label={`Run ${routine.name} on schedule`}
          onCheckedChange={() => void controller.toggle(routine)}
        />
        <RoutineMenu
          routine={routine}
          working={working}
          edit={edit}
          remove={() => controller.setDeleting(routine)}
        />
      </div>
    </li>
  );
};
