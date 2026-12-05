import type { Role, Run } from '@pitchcrew/core';
import { Square } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { TurnDuration } from '@/ChatTurn/components/TurnDuration.tsx';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { browserRunHeadingState } from '../presentation.ts';
import type { AgentBrowserProps } from '../types.ts';

/** The expanded column's run line: who, its state in the chip's words, time and Stop. */
export const BrowserRunHeading = ({
  role,
  run,
  approving,
  held,
  working,
  action,
}: Pick<AgentBrowserProps, 'action' | 'working'> & {
  role: Role;
  run: Run | undefined;
  approving: boolean;
  /** The user holds the page the run uses: it is paused for them, not working. */
  held: boolean;
}) => {
  const { active, beadStatus, stateClassName, stateLabel, durationRun, stopRunId } =
    browserRunHeadingState(run, approving, held);
  return (
    <header className="browser-run-heading">
      <RoleAvatar agentRole={role.id} size="small" />
      <strong className="truncate">{role.name}</strong>
      {beadStatus ? <StatusBead status={beadStatus} /> : null}
      {/* While the run is live the header chip already names its state; the line keeps the bead,
       time and Stop. Finished runs say how they ended. */}
      <span className={stateClassName}>{stateLabel}</span>
      {durationRun ? (
        <TurnDuration
          runId={durationRun.id}
          startedAt={durationRun.startedAt}
          finishedAt={durationRun.finishedAt}
          active={active}
        />
      ) : null}
      {stopRunId ? (
        <Button
          size="sm"
          variant="ghost"
          className="browser-run-stop"
          disabled={working}
          onClick={() => void action(`/runs/${stopRunId}/cancel`, 'POST').catch(() => {})}
        >
          <Square size={12} aria-hidden="true" /> Stop
        </Button>
      ) : null}
    </header>
  );
};
