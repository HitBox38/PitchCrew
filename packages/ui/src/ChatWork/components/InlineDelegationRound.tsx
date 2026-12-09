import { useState } from 'react';
import { delegationRoundLifecycle } from '@pitchcrew/core/lifecycles';
import type { DelegationRound, Snapshot } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { roundBead, roundLabel, roundMembers } from '@/ChatWork/rounds.ts';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { TurnDuration } from '@/ChatTurn/components/TurnDuration.tsx';
import { timeAgo } from '@/lib/time.ts';
import { ChevronDown } from 'lucide-react';
import { InlineRoundMemberRow } from './InlineRoundMemberRow.tsx';

/**
 * Transcript-embedded Delegation Round card. Reads exclusively from Snapshot (`data.tasks` and
 * `data.runs`) so viewing Conversation never triggers `/api/tasks/content`.
 */
export const InlineDelegationRound = ({
  round,
  data,
  name,
  thread,
  action,
  working,
}: {
  round: DelegationRound;
  data: Snapshot;
  name: (id: string) => string;
  thread: string;
  action?: Action;
  working?: boolean;
}) => {
  const settled = delegationRoundLifecycle.is('settled', round.status);
  const [preference, setPreference] = useState<{ settled: boolean; open: boolean } | null>(null);
  const open = preference?.settled === settled ? preference.open : !settled;
  const members = roundMembers(round, data.tasks ?? []);
  const bead = roundBead(round, data.tasks ?? []);
  const status = roundLabel(round, data.tasks ?? []);
  const count = round.delegates.length;
  const stopRun = action
    ? (runId: string) => {
        void action(`/runs/${runId}/cancel`, 'POST').catch(() => {});
      }
    : undefined;
  return (
    <section
      className="chat-inline-round"
      data-status={round.status}
      aria-label={`Delegation round by ${name(round.leadId)}`}
    >
      <Collapsible open={open} onOpenChange={(next) => setPreference({ settled, open: next })}>
        <CollapsibleTrigger className="chat-inline-round-trigger">
          <StatusBead status={bead} />
          <span className="chat-inline-round-title">
            {name(round.leadId)} delegated to {count} {count === 1 ? 'agent' : 'agents'}
          </span>
          <span className="chat-inline-round-meta">
            <span>{status}</span>
            <span aria-hidden="true">·</span>
            {settled ? (
              <time dateTime={round.createdAt}>{timeAgo(round.createdAt)}</time>
            ) : (
              <TurnDuration startedAt={round.createdAt} finishedAt={null} active />
            )}
          </span>
          <ChevronDown size={14} className="chat-inline-round-chevron" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="chat-inline-round-members">
            {members.map((member) => (
              <InlineRoundMemberRow
                key={member.key}
                member={member}
                run={member.runId ? data.runs?.find((item) => item.id === member.runId) : undefined}
                name={name}
                thread={thread}
                working={working}
                onStop={stopRun}
              />
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
};
