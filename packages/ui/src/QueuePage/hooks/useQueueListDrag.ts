import { useState, type DragEvent } from 'react';
import { acceptsListDrag, dropEdge, readDragPayload, setActiveDrag } from '../drag.ts';

type DropTarget = { id: string; edge: 'before' | 'after' } | null;

/** List-scoped drag state and drop-edge tracking for `QueueList`. */
export const useQueueListDrag = (
  group: string,
  busy: boolean,
  onDropItem: (draggedId: string, beforeId: string | null) => void,
) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<DropTarget>(null);
  const clear = () => {
    setActiveDrag(null);
    setDraggingId(null);
    setTarget(null);
  };
  const start = (id: string) => {
    setActiveDrag({ group, id });
    setDraggingId(id);
  };
  const dragOver = (event: DragEvent<HTMLElement>, id: string, canDrop: boolean) => {
    if (!canDrop || busy || !acceptsListDrag(group, id)) return;
    event.preventDefault();
    const edge = dropEdge(event);
    if (target?.id !== id || target.edge !== edge) setTarget({ id, edge });
  };
  const dragLeave = (event: DragEvent<HTMLElement>, id: string) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null) && target?.id === id)
      setTarget(null);
  };
  const drop = (
    event: DragEvent<HTMLElement>,
    id: string,
    nextId: string | null,
    canDrop: boolean,
  ) => {
    if (!canDrop || busy || !acceptsListDrag(group, id)) return;
    event.preventDefault();
    event.stopPropagation();
    const edge = dropEdge(event);
    clear();
    const draggedId = readDragPayload(event, group, id);
    if (draggedId) onDropItem(draggedId, edge === 'before' ? id : nextId);
  };
  return { draggingId, target, start, clear, dragOver, dragLeave, drop };
};
