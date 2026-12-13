import type { ChatViewModel } from '@/ChatView/types.ts';
import { ThreadWidth } from './ThreadWidth.tsx';
import { useThreadFrame } from '../context.ts';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@pitchcrew/design-system/dropdown-menu';
import {
  Archive,
  Plus,
  Bell,
  BookOpen,
  Play,
  Settings,
  SlidersHorizontal,
  Users,
} from 'lucide-react';

export const ThreadOptions = ({ chat }: { chat: ChatViewModel }) => {
  const { section, card, create } = useThreadFrame();
  const { conversation, setDialog, patchConversation, working, readOnly } = chat;
  const history = chat.data.messageHistory?.threads[chat.thread];
  return (
    <>
      <DropdownMenuGroup>
        {card && (
          <DropdownMenuItem onClick={() => create(card.id)}>
            <Plus /> New thread for this job
          </DropdownMenuItem>
        )}
        {!readOnly ? (
          <>
            <DropdownMenuItem disabled={!!section} onClick={() => setDialog('manage')}>
              <Users /> {section ? 'Close job tools to change job' : 'Name, participants and job'}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog('runtime')}>
              <SlidersHorizontal /> Conversation runtime
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuItem onClick={() => setDialog('memory')}>
          <BookOpen /> Agent memory
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => chat.onConfigure(chat.roleId)}>
          <Settings /> Agent defaults
        </DropdownMenuItem>
        {!readOnly && (chat.messages.length > 0 || !!history?.count) ? (
          <DropdownMenuItem
            disabled={working || !!chat.running.length || !!chat.questions.length}
            onClick={() =>
              void chat.action(`/conversations/${chat.thread}/continue`).catch(() => {})
            }
          >
            <Play /> Continue with summary
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <ThreadWidth chat={chat} />
      {conversation ? (
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={working}
            onClick={() => void patchConversation({ notifyAll: !conversation.notifyAll })}
          >
            <Bell />{' '}
            {conversation.notifyAll
              ? 'Use outcome notifications'
              : 'Notify for every agent message'}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={working}
            onClick={() => void patchConversation({ archived: !conversation.archived })}
          >
            <Archive />{' '}
            {card
              ? conversation.archived
                ? 'Restore thread'
                : 'Settle thread'
              : conversation.archived
                ? 'Restore conversation'
                : 'Archive conversation'}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      ) : null}
    </>
  );
};
