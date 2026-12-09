import { useState } from 'react';
import type { Run } from '@pitchcrew/core';
import { Trace, TraceCollapsible, TraceCollapsibleContent } from '@pitchcrew/design-system/trace';
import { ActivityEntries } from './ActivityEntries.tsx';
import { activityPreview, activitySummary, blockedSteps } from '../activity-summary.ts';
import { TurnActivityTrigger } from './TurnActivityTrigger.tsx';
import { useRunWait } from '../hooks/useRunWait.ts';

/** One disclosure per turn; live turns stream open and settle collapsed behind their summary. */
export const TurnActivity = ({ run, replying = false }: { run: Run; replying?: boolean }) => {
  const active = run.status === 'running';
  const [preference, setPreference] = useState<{ active: boolean; open: boolean } | null>(null);
  const open = preference?.active === active ? preference.open : active;
  const { approval, waiting, blocked } = useRunWait(run);
  const entries = run.activity ?? [];
  const summary = activitySummary(entries);
  if (!summary && !run.activityTruncated) return null;
  const waitingSteps = blockedSteps(entries, blocked);
  const preview = activityPreview(run, waiting, approval ? waitingSteps : undefined);
  return (
    <div className="chat-turn-body ml-7.5" data-active={active || undefined}>
      <Trace className="chat-turn-trace">
        <TraceCollapsible
          open={open}
          onOpenChange={(next) => setPreference({ active, open: next })}
          className="chat-turn-activity"
        >
          <TurnActivityTrigger run={run} open={open} replying={replying} />
          <TraceCollapsibleContent className="chat-turn-log">
            <ActivityEntries entries={entries} waiting={waitingSteps} />
            {run.activityTruncated ? (
              <p className="chat-turn-truncated">
                Activity is limited to 80 entries; some steps are omitted.
              </p>
            ) : null}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
      {!open && preview.length ? (
        <div className="chat-turn-preview">
          <ActivityEntries entries={preview} waiting={waitingSteps} />
        </div>
      ) : null}
    </div>
  );
};
