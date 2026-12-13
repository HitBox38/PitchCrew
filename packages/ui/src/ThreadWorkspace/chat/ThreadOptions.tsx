import type { ChatViewModel } from '@/ChatView/types.ts';
import { useThreadFrame } from '../context.ts';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@pitchcrew/design-system/dropdown-menu';
import {
  Archive,
  Bell,
  BookOpen,
  Columns3,
  Play,
  Settings,
  SlidersHorizontal,
  Users,
} from 'lucide-react';

export const ThreadOptions = ({ chat }: { chat: ChatViewModel }) => {
  const { section } = useThreadFrame();
  const { conversation, setDialog, patchConversation, working, readOnly } = chat;
  const history = chat.data.messageHistory?.threads[chat.thread];
  return (
    <>
      <DropdownMenuGroup>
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
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Columns3 /> Reading width
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup value={chat.width} onValueChange={chat.setWidth}>
            <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="wide">Wide</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="full">Full width</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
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
            <Archive /> {conversation.archived ? 'Restore' : 'Archive'} conversation
          </DropdownMenuItem>
        </DropdownMenuGroup>
      ) : null}
    </>
  );
};
