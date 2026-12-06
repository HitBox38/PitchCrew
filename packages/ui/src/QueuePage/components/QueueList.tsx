import { useState, type ReactNode } from 'react';
import { m } from 'motion/react';
import { QueueGrip } from './QueueGrip.tsx';
import { useQueueListDrag } from '../hooks/useQueueListDrag.ts';
import { useQueueOrder } from '../hooks/useQueueOrder.ts';
import { queueMoves } from '../helpers.ts';
import type { QueueMoves } from '../types.ts';

/** Ordered list with drag, arrow-key and menu reordering; announces only real outcomes. */
export const QueueList = <T extends { id: string }>({
  items,
  group,
  label,
  commit,
  render,
  labelOf,
  className = '',
  movable = () => true,
}: {
  items: T[];
  /** Internal drag-scoping key; keep separate from the human-readable `label`. */
  group: string;
  label: string;
  commit: (id: string, beforeId: string | null) => Promise<unknown>;
  render: (item: T, handle: ReactNode, moves: QueueMoves, gutter: boolean) => ReactNode;
  labelOf?: (item: T) => string;
  className?: string;
  movable?: (item: T) => boolean;
}) => {
  const model = useQueueOrder(items, commit);
  const [announcement, setAnnouncement] = useState('');
  const head = model.visible.findIndex(movable);
  const canReorder = model.visible.filter(movable).length > 1;
  const performMove = async (id: string, beforeId: string | null) => {
    const item = model.visible.find((entry) => entry.id === id);
    const rest = model.visible.filter((entry) => entry.id !== id);
    const nextIndex = beforeId ? rest.findIndex((entry) => entry.id === beforeId) : rest.length;
    const outcome = await model.move(id, beforeId);
    if (!item || outcome === 'noop') return;
    const name = labelOf?.(item) ?? 'Item';
    if (outcome === 'moved' && nextIndex >= 0)
      setAnnouncement(`Moved ${name} to position ${nextIndex + 1} of ${model.visible.length}`);
    else if (outcome === 'failed') setAnnouncement(`Couldn’t move ${name}`);
  };
  const drag = useQueueListDrag(
    group,
    model.busy,
    (id, beforeId) => void performMove(id, beforeId),
  );
  return (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
      <ol className={`queue-list ${className}`} aria-label={label}>
        {model.visible.map((item, index) => {
          const itemMovable = movable(item);
          const move = (beforeId: string | null) => () => void performMove(item.id, beforeId);
          const moves: QueueMoves = itemMovable ? queueMoves(model.visible, index, head, move) : {};
          const handle =
            canReorder && itemMovable ? (
              <QueueGrip
                group={group}
                id={item.id}
                itemLabel={labelOf?.(item)}
                busy={model.busy}
                moves={moves}
                onStart={() => drag.start(item.id)}
                onEnd={drag.clear}
              />
            ) : null;
          return (
            <m.li
              key={item.id}
              layout="position"
              className="queue-list-item"
              data-dragging={drag.draggingId === item.id ? '' : undefined}
              data-drop={drag.target?.id === item.id ? drag.target.edge : undefined}
              onDragOver={(event) => drag.dragOver(event, item.id, itemMovable)}
              onDragLeave={(event) => drag.dragLeave(event, item.id)}
              onDrop={(event) =>
                drag.drop(event, item.id, model.visible[index + 1]?.id ?? null, itemMovable)
              }
            >
              {render(item, handle, moves, canReorder)}
            </m.li>
          );
        })}
      </ol>
    </>
  );
};
