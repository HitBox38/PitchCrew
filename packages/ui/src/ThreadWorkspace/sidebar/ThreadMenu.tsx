import type { Conversation } from '@pitchcrew/core';
import { menuComponents } from '@pitchcrew/design-system/menu-components';
import { Archive, CheckCheck, Trash2, Undo2 } from 'lucide-react';
import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';

/** Actions for one job thread, matching the thread's own options in the main pane. */
export const ThreadMenu = ({
  conversation,
  unread,
  busy,
  context = false,
}: {
  conversation: Conversation;
  unread: boolean;
  busy: boolean;
  context?: boolean;
}) => {
  const Menu = menuComponents(context);
  const { app, actions } = useThreadFrame();
  const markRead = useChatPreferenceStore((state) => state.markRead);
  return (
    <Menu.Group>
      {unread && (
        <Menu.Item onClick={() => markRead(conversation.id, new Date().toISOString())}>
          <CheckCheck />
          Mark as read
        </Menu.Item>
      )}
      <Menu.Item disabled={app.working} onClick={() => void actions.archive(conversation)}>
        {conversation.archived ? <Undo2 /> : <Archive />}
        {conversation.archived ? 'Restore thread' : 'Settle thread'}
      </Menu.Item>
      <Menu.Item
        disabled={app.working || busy}
        variant="destructive"
        onClick={() => actions.requestDelete(conversation)}
      >
        <Trash2 />
        Delete thread
      </Menu.Item>
    </Menu.Group>
  );
};

/** Archive or delete a standalone conversation, everywhere rather than on this device only. */
export const ConversationItems = ({
  chat,
  rowKey,
  busy,
  context = false,
}: {
  chat: Conversation;
  rowKey: string;
  busy: boolean;
  context?: boolean;
}) => {
  const Menu = menuComponents(context);
  const { app, actions } = useThreadFrame();
  const { place, positions } = usePlacements();
  return (
    <>
      <Menu.Item
        disabled={app.working}
        onClick={() => {
          // Restoring also drops a settled placement, so the conversation is active again.
          if (chat.archived && positions[rowKey] === 'settled') place(rowKey);
          void actions.archive(chat);
        }}
      >
        <Archive />
        {chat.archived ? 'Restore' : 'Archive'} conversation
      </Menu.Item>
      <Menu.Item
        disabled={app.working || busy}
        variant="destructive"
        onClick={() => actions.requestDelete(chat)}
      >
        <Trash2 />
        Delete conversation
      </Menu.Item>
    </>
  );
};
