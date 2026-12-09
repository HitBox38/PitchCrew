import type { RefObject } from 'react';
import type { Conversation, Role } from '@pitchcrew/core';
import {
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@pitchcrew/design-system/dropdown-menu';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { Users } from 'lucide-react';
import { addressAgents } from '../draft-insert.ts';

export const ComposerRecipientMenu = ({
  thread,
  participants,
  roles,
  conversation,
  inputRef,
  canDelegate,
  name,
  onDelegate,
}: {
  thread: string;
  participants: string[];
  roles: Role[];
  conversation?: Conversation;
  inputRef: RefObject<HTMLDivElement | null>;
  canDelegate: boolean;
  name: (id: string) => string;
  onDelegate?: () => void;
}) => (
  <DropdownMenuContent side="top" align="start" className="chat-recipient-menu w-64">
    <DropdownMenuGroup>
      <DropdownMenuLabel>Route this message</DropdownMenuLabel>
      <DropdownMenuItem
        onClick={() => {
          addressAgents(
            thread,
            participants.map((id) => ({ id, name: name(id) })),
          );
          inputRef.current?.focus();
        }}
      >
        <Users size={15} aria-hidden="true" />
        <span className="grid gap-0.5">
          <span>Everyone ({participants.length} agents)</span>
          <small className="text-muted-foreground">Address all participants</small>
        </span>
      </DropdownMenuItem>
      {participants.map((id) => {
        const agent = roles.find((item) => item.id === id);
        const label = name(id);
        const isLead = id === conversation?.leadId;
        const paused = agent ? !agent.enabled || !!agent.retiredAt : false;
        return (
          <DropdownMenuItem
            key={id}
            onClick={() => {
              addressAgents(thread, [{ id, name: label }]);
              inputRef.current?.focus();
            }}
          >
            <RoleAvatar agentRole={id} size="small" />
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="truncate">{label}</span>
              {isLead ? <span className="chat-lead-tag">Lead</span> : null}
              {paused ? <small className="text-muted-foreground">Paused</small> : null}
            </span>
          </DropdownMenuItem>
        );
      })}
    </DropdownMenuGroup>
    {onDelegate ? (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={!canDelegate} onClick={onDelegate}>
            <Users size={15} aria-hidden="true" />
            <span className="grid gap-0.5">
              <span>Delegate to several agents…</span>
              <small className="text-muted-foreground">
                Runs each as a parallel subtask; lead collects results
              </small>
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </>
    ) : null}
  </DropdownMenuContent>
);
