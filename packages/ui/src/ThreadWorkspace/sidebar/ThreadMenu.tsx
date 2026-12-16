import type { Conversation } from '@pitchcrew/core';
import { menuComponents } from '@pitchcrew/design-system/menu-components';
import { Archive, ArrowUpToLine, CheckCheck, Trash2, Undo2 } from 'lucide-react';
import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';
import type { Shelf } from '../threads.ts';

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

/**
 * A standalone conversation lives on Chats. It can move to Active on this device and back again;
 * archiving and deleting apply everywhere.
 */
export const ConversationItems = ({
  chat,
  rowKey,
  shelf,
  busy,
  context = false,
}: {
  chat: Conversation;
  rowKey: string;
  shelf: Shelf;
  busy: boolean;
  context?: boolean;
}) => {
  const Menu = menuComponents(context);
  const { app, actions } = useThreadFrame();
  const { place, positions } = usePlacements();
  // A saved move or an older settled placement. Dropping one writes 'unpinned': no pin returns.
  const moved = positions[rowKey] === 'active' || positions[rowKey] === 'settled';
  return (
    <>
      {!chat.archived && (moved || shelf === 'Chats') && (
        <Menu.Item disabled={busy} onClick={() => place(rowKey, moved ? 'unpinned' : 'active')}>
          {moved ? <Undo2 /> : <ArrowUpToLine />}
          {moved ? 'Move to Chats' : 'Move to Active'}
        </Menu.Item>
      )}
      <Menu.Item
        disabled={app.working}
        onClick={() => {
          // Either way a saved move is dropped, so the conversation lands on Settled or Chats.
          if (moved) place(rowKey, 'unpinned');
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
