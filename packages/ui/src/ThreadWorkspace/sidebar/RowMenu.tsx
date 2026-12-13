import { useNow } from '@/ClayInterface/hooks/useNow.ts';
import { menuComponents } from '@pitchcrew/design-system/menu-components';
import {
  Pin,
  PinOff,
  CircleCheck,
  Undo2,
  AlarmClock,
  Trash2,
  Archive,
  PanelRight,
} from 'lucide-react';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';
import { shelfFor, type ThreadRow } from '../threads.ts';

export const RowMenu = ({ row, context = false }: { row: ThreadRow; context?: boolean }) => {
  const Menu = menuComponents(context);
  const { app, actions } = useThreadFrame();
  const { place, positions } = usePlacements();
  const { key, card } = row;
  const shelf = shelfFor(row, positions[key], useNow());
  const pinned = shelf === 'Pinned';
  const snoozed = shelf === 'Snoozed';
  const settled = shelf === 'Settled';
  const busy = row.working || row.queued || row.asks.length > 0;
  const active = card ? undefined : row.preferred;
  const pin = () => place(key, pinned ? 'unpinned' : 'pinned');
  return (
    <Menu.Group>
      <Menu.Item onClick={pin}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? 'Unpin' : 'Pin'} {card ? 'job' : 'thread'}
      </Menu.Item>
      {!active?.archived && (
        <Menu.Item
          disabled={busy}
          onClick={() => place(key, snoozed ? 'unpinned' : Date.now() + 3600000)}
        >
          <AlarmClock />
          {snoozed ? (card ? 'Wake job' : 'Wake thread') : 'Snooze for an hour'}
        </Menu.Item>
      )}
      <Menu.Item disabled={busy} onClick={() => place(key, settled ? 'active' : 'settled')}>
        {settled ? <Undo2 /> : <CircleCheck />}
        {settled ? 'Move to Active' : card ? 'Settle job' : 'Settle thread'}
      </Menu.Item>
      {card && (
        <>
          <Menu.Item onClick={() => app.openCard(card.id)}>
            <PanelRight />
            Job tools
          </Menu.Item>
        </>
      )}
      {active && (
        <>
          <Menu.Item disabled={app.working} onClick={() => void actions.archive(active)}>
            <Archive />
            {active.archived ? 'Restore' : 'Archive'} conversation
          </Menu.Item>
          <Menu.Item
            disabled={app.working || busy}
            variant="destructive"
            onClick={() => actions.requestDelete(active)}
          >
            <Trash2 />
            Delete conversation
          </Menu.Item>
        </>
      )}
    </Menu.Group>
  );
};
