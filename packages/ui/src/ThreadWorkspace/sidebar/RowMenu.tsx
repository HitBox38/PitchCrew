import { useNow } from '@/ClayInterface/hooks/useNow.ts';
import { markRowRead } from './status.ts';
import { ConversationItems } from './ThreadMenu.tsx';
import { menuComponents } from '@pitchcrew/design-system/menu-components';
import {
  Pin,
  PinOff,
  CircleCheck,
  CheckCheck,
  Undo2,
  AlarmClock,
  PanelRight,
  Plus,
} from 'lucide-react';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';
import { shelfFor, type ThreadRow } from '../threads.ts';

/** Row actions. A row narrowed by a search or a filter still acts on all of its threads. */
export const RowMenu = ({
  row,
  context = false,
  onOpen,
}: {
  row: ThreadRow;
  context?: boolean;
  onOpen?: () => void;
}) => {
  const Menu = menuComponents(context);
  const { app, create, rows } = useThreadFrame();
  const { place, positions } = usePlacements();
  const { key, card } = row;
  const shelf = shelfFor(row, positions[key], useNow());
  const pinned = shelf === 'Pinned';
  const snoozed = shelf === 'Snoozed';
  const settled = shelf === 'Settled';
  const busy = row.working || row.queued || row.asks.length > 0;
  const chat = card ? undefined : row.preferred;
  return (
    <Menu.Group>
      <Menu.Item onClick={() => place(key, pinned ? 'unpinned' : 'pinned')}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? 'Unpin' : 'Pin'} {card ? 'job' : 'thread'}
      </Menu.Item>
      {row.unread && (
        <Menu.Item onClick={() => markRowRead(rows.find((item) => item.key === key) ?? row)}>
          <CheckCheck />
          Mark as read
        </Menu.Item>
      )}
      {!chat?.archived && (
        <Menu.Item
          disabled={busy}
          onClick={() => place(key, snoozed ? 'unpinned' : Date.now() + 3600000)}
        >
          <AlarmClock />
          {snoozed ? (card ? 'Wake job' : 'Wake thread') : 'Snooze for an hour'}
        </Menu.Item>
      )}
      {/* A job settles on this device only. A conversation settles by archiving, everywhere. */}
      {card || (settled && !chat?.archived) ? (
        <Menu.Item disabled={busy} onClick={() => place(key, settled ? 'active' : 'settled')}>
          {settled ? <Undo2 /> : <CircleCheck />}
          {settled ? 'Move to Active' : 'Settle job'}
        </Menu.Item>
      ) : null}
      {card && (
        <>
          <Menu.Item
            onClick={() => {
              onOpen?.();
              create(card.id);
            }}
          >
            <Plus />
            New thread
          </Menu.Item>
          <Menu.Item onClick={() => app.openCard(card.id)}>
            <PanelRight />
            Job tools
          </Menu.Item>
        </>
      )}
      {chat && <ConversationItems chat={chat} rowKey={key} busy={busy} context={context} />}
    </Menu.Group>
  );
};
