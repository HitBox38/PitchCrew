import { usePinnedRows } from './pin-order.ts';
import { ChevronRight, Pin } from 'lucide-react';
import { useState } from 'react';
import { useThreadFrame } from '../context.ts';
import type { Shelf, ThreadRow } from '../threads.ts';
import { ThreadLink } from './ThreadLink.tsx';
import { useSidebarState } from './state.ts';
import { shelfSummary } from './status.ts';

const page = 40;

export const ThreadShelf = ({ name, rows: unsorted }: { name: Shelf; rows: ThreadRow[] }) => {
  const { current, chat } = useThreadFrame();
  const { ordered: rows, drag } = usePinnedRows(unsorted, name === 'Pinned');
  const index = rows.findIndex((row) => row.key === current?.key);
  const [limit, setLimit] = useState(page);
  const choice = useSidebarState((state) => state.shelves[name]);
  const foldShelf = useSidebarState((state) => state.foldShelf);
  // The user's last choice holds across visits. A folded shelf still shows the open thread.
  const folded = rows.length > 0 && (choice ?? (name === 'Settled' || name === 'Snoozed'));
  const end = Math.max(index + 1, limit);
  if (!rows.length && name !== 'Settled') return null;
  const shown = folded ? (index < 0 ? [] : [index]) : rows.slice(0, end).map((_, i) => i);
  const { waiting, failed, unread } = shelfSummary(
    folded ? rows.filter((_, i) => i !== index) : [],
  );
  return (
    <section className="tw-shelf" data-shelf={name}>
      <button
        type="button"
        className="tw-shelf-title"
        aria-expanded={rows.length ? !folded : undefined}
        disabled={!rows.length}
        onClick={() => foldShelf(name, !folded)}
      >
        {name === 'Pinned' && <Pin size={12} aria-hidden="true" />}
        {name}
        {waiting > 0 && (
          <strong className="tw-shelf-waiting" data-failed={failed || undefined}>
            {waiting}
            <span className="sr-only"> need you</span>
          </strong>
        )}
        {unread && !waiting && (
          <span className="tw-unread">
            <span className="sr-only">Unread</span>
          </span>
        )}
        <span className="tw-shelf-count">{rows.length}</span>
        <ChevronRight size={13} aria-hidden="true" />
      </button>
      {shown.map((i) => (
        <ThreadLink
          selected={index === i}
          active={index === i ? chat?.id : undefined}
          drag={folded ? undefined : drag}
          index={drag && !folded ? i : undefined}
          row={rows[i]}
          key={rows[i].key}
        />
      ))}
      {!folded && rows.length > end && (
        <button
          type="button"
          className="tw-list-note tw-more-rows"
          onClick={() => setLimit(end + page)}
        >
          Show {Math.min(rows.length - end, page)} more
        </button>
      )}
    </section>
  );
};
