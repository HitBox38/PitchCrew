import type { ChatComposerProps } from '../types.ts';
import { messageTargets, recipientLabel } from '../composer-status.ts';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { DropdownMenu, DropdownMenuTrigger } from '@pitchcrew/design-system/dropdown-menu';
import { ChevronDown } from 'lucide-react';
import { ComposerRecipientMenu } from './ComposerRecipientMenu.tsx';

/**
 * Names who the drafted message reaches. In multi-agent conversations, opens a routing menu
 * to address Everyone, @mention a participant, or open multi-agent delegation.
 */
export const ComposerRecipient = ({
  thread,
  participants,
  recipientItems,
  draft,
  data,
  conversation,
  inputRef,
  available,
  working,
  readOnly,
  onDelegate,
}: ChatComposerProps & { onDelegate?: () => void }) => {
  if (!participants.length) return null;
  const name = (id: string) => recipientItems.find((item) => item.value === id)?.label ?? id;
  const targets = messageTargets(draft, participants);
  const label = recipientLabel(targets, participants, name);
  const group = participants.length > 1;
  const avatars = (
    <span className="chat-composer-recipient-avatars" aria-hidden="true">
      {targets.slice(0, 3).map((id) => (
        <RoleAvatar key={id} agentRole={id} size="small" />
      ))}
    </span>
  );
  if (!group) {
    return (
      <span className="chat-composer-recipient" data-empty={targets.length ? undefined : ''}>
        {avatars}
        <span className="sr-only">Messaging</span>
        <span className="chat-composer-recipient-name">{label}</span>
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="chat-composer-recipient"
            data-group=""
            data-empty={targets.length ? undefined : ''}
            disabled={!available}
            title="Route this message to everyone, @mention an agent, or delegate"
          />
        }
        aria-label={`Route message: ${label}`}
      >
        {avatars}
        <span className="chat-select-prefix">To</span>
        <span className="chat-composer-recipient-name">{label}</span>
        <ChevronDown size={12} className="chat-composer-recipient-chevron" aria-hidden="true" />
      </DropdownMenuTrigger>
      <ComposerRecipientMenu
        thread={thread}
        participants={participants}
        roles={data.roles}
        conversation={conversation}
        inputRef={inputRef}
        canDelegate={!readOnly && available && !working}
        name={name}
        onDelegate={onDelegate}
      />
    </DropdownMenu>
  );
};
