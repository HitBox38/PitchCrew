import type { Run, Snapshot, UserInputRequest } from '@pitchcrew/core';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { Star } from 'lucide-react';
import { participantStates } from '../helpers.ts';
import { StatusBead } from './StatusBead.tsx';
import { useBrowserPresenceField } from '@/DesktopBrowserHost/presence.ts';
import { Button } from '@pitchcrew/design-system/button';

const shown = 3;

interface Props {
  participants: string[];
  running: Run[];
  questions: UserInputRequest[];
  data: Snapshot;
  leadId?: string | null;
  readOnly?: boolean;
  onSelectParticipant?: (role: { id: string; name: string }) => void;
  onManage?: () => void;
}

/** Interactive header agent pills (@mention in groups, manage lone agent, static in read-only). */
export const ChatParticipants = (props: Props) => {
  const { participants, running, questions, data, leadId, readOnly } = props;
  const heldSet = new Set(useBrowserPresenceField('heldRuns'));
  const approvals = data.computerApprovals.filter(
    (approval) => approval.status === 'pending' && running.some((run) => run.id === approval.runId),
  );
  const held = running.filter((run) => heldSet.has(run.id));
  const states = participantStates(participants, running, [...questions, ...approvals, ...held]);
  const isGroup = states.length > 1;
  const extra = states.length - shown;
  const renderPill = ({ id, status }: (typeof states)[number]) => {
    const label = data.roles.find((role) => role.id === id)?.name ?? id;
    const isLead = isGroup && id === leadId;
    const leadSuffix = isLead ? ' (Lead)' : '';
    const beadLabel = `${label} ${status === 'running' ? 'is working' : 'is waiting for you'}`;
    const body = (
      <>
        <RoleAvatar agentRole={id} size="small" />
        <span className="clay-participant-name">{label}</span>
        {isLead ? <Star size={10} className="clay-participant-lead" aria-hidden="true" /> : null}
        {status ? <StatusBead status={status} label={beadLabel} /> : null}
      </>
    );
    if (readOnly) {
      return (
        <span
          key={id}
          className="clay-participant"
          data-lead={isLead ? '' : undefined}
          title={`${label}${leadSuffix}`}
        >
          {body}
        </span>
      );
    }
    const title = isGroup
      ? `${label}${leadSuffix} · Click to @mention`
      : `${label} · Manage conversation`;
    const aria = isGroup ? `Mention ${label}${leadSuffix}` : title;
    return (
      <Button
        key={id}
        variant="ghost"
        size="xs"
        className="clay-participant"
        data-lead={isLead ? '' : undefined}
        title={title}
        aria-label={aria}
        onClick={() => props.onSelectParticipant?.({ id, name: label })}
      >
        {body}
      </Button>
    );
  };
  return (
    <span className="clay-participants" data-group={isGroup ? '' : undefined}>
      {states.slice(0, shown).map(renderPill)}
      {extra > 0 && readOnly ? (
        <span className="clay-participant-more" aria-label={`${extra} more agents`}>
          +{extra}
        </span>
      ) : extra > 0 ? (
        <Button
          variant="ghost"
          size="xs"
          className="clay-participant-more"
          aria-label={`${extra} more agents · Manage conversation`}
          title="Manage participants"
          onClick={props.onManage}
        >
          +{extra}
        </Button>
      ) : null}
    </span>
  );
};
