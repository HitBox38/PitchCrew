import type { Run } from '@pitchcrew/core';
import type { roundMembers } from '@/ChatWork/rounds.ts';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { TurnDuration } from '@/ChatTurn/components/TurnDuration.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { Link } from '@tanstack/react-router';
import { taskLabels } from '@/lib/task-status.ts';

export type RoundMember = ReturnType<typeof roundMembers>[number];

export const InlineRoundMemberRow = ({
  member,
  run,
  name,
  thread,
  working,
  onStop,
}: {
  member: RoundMember;
  run?: Run;
  name: (id: string) => string;
  thread: string;
  working?: boolean;
  onStop?: (runId: string) => void;
}) => {
  const statusText =
    member.part === 'collection' && member.status === 'queued'
      ? 'After delegates finish'
      : (taskLabels[member.status as keyof typeof taskLabels] ?? member.status);
  return (
    <li className="chat-inline-round-member" data-part={member.part}>
      <StatusBead status={member.status} />
      <RoleAvatar agentRole={member.roleId} size="small" />
      <div className="chat-inline-round-member-body">
        <div className="chat-inline-round-member-title">
          <strong>{name(member.roleId)}</strong>
          <span>{member.part === 'collection' ? 'Collects the results' : 'Subtask'}</span>
        </div>
        {member.part === 'delegate' && member.content ? (
          <p className="chat-inline-round-subtask" title={member.content}>
            {member.content}
          </p>
        ) : null}
        {member.error ? <p className="chat-inline-round-error">{member.error}</p> : null}
      </div>
      <div className="chat-inline-round-member-meta">
        {run ? (
          <TurnDuration
            runId={run.id}
            startedAt={run.startedAt}
            finishedAt={run.finishedAt}
            active={run.status === 'running'}
          />
        ) : null}
        <span className="chat-inline-round-state">{statusText}</span>
        {member.threadId !== thread ? (
          <Button
            variant="ghost"
            size="xs"
            nativeButton={false}
            className="chat-inline-round-open"
            render={
              <Link
                to="/chat/$thread"
                params={{ thread: member.threadId }}
                search={member.runId ? { run: member.runId } : undefined}
              />
            }
          >
            Open
          </Button>
        ) : null}
        {member.status === 'running' && member.runId && onStop ? (
          <Button
            variant="ghost"
            size="xs"
            className="chat-inline-round-stop"
            disabled={working}
            onClick={() => onStop(member.runId!)}
          >
            Stop
          </Button>
        ) : null}
      </div>
    </li>
  );
};
