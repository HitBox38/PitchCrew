import { usePinnedRows } from './pin-order.ts';
import { ChevronRight, Pin } from 'lucide-react';
import { useState } from 'react';
import { useThreadFrame } from '../context.ts';
import type { Shelf, ThreadRow } from '../threads.ts';
import { ThreadLink } from './ThreadLink.tsx';

export const ThreadShelf = ({
  name,
  rows: unsorted,
  now,
}: {
  name: Shelf;
  rows: ThreadRow[];
  now: number;
}) => {
  const { current, chat } = useThreadFrame();
  const { ordered: rows, drag } = usePinnedRows(unsorted, name === 'Pinned');
  const index = rows.findIndex((row) => row.key === current?.key);
  const [limit, setLimit] = useState(40);
  const [fold, setFold] = useState<{ key?: string; closed: boolean }>();
  const closed =
    fold && (fold.key === current?.key || index < 0)
      ? fold.closed
      : index < 0 && (name === 'Settled' || name === 'Snoozed');
  const end = Math.max(index + 1, limit);
  if (!rows.length && name !== 'Settled') return null;
  return (
    <section className="tw-shelf" data-shelf={name}>
      {name !== 'Active' || rows.length > 0 ? (
        <button
          type="button"
          className="tw-shelf-title"
          aria-expanded={!closed}
          disabled={!rows.length}
          onClick={() => setFold({ key: current?.key, closed: !closed })}
        >
          {name === 'Pinned' && <Pin size={12} />}
          {name}
          <span>{rows.length}</span>
          <ChevronRight size={13} />
        </button>
      ) : null}
      {!closed && (
        <>
          {rows.slice(0, end).map((row, i) => (
            <ThreadLink
              selected={index === i}
              grouped={name === 'Working'}
              active={index === i ? chat?.id : undefined}
              drag={drag}
              index={drag ? i : undefined}
              row={row}
              now={now}
              key={row.key}
            />
          ))}
          {rows.length > end && (
            <button type="button" className="tw-list-note" onClick={() => setLimit(end + 40)}>
              Show {Math.min(rows.length - end, 40)} more
            </button>
          )}
        </>
      )}
    </section>
  );
};
