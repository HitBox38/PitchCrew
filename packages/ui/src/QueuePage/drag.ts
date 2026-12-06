import type { DragEvent } from 'react';

type ActiveDrag = { group: string; id: string } | null;

// Browser dragover hides dataTransfer payloads; tracking the active drag prevents cross-list drops.
let current: ActiveDrag = null;

export const setActiveDrag = (drag: ActiveDrag) => {
  current = drag;
};

export const acceptsListDrag = (group: string, id: string) =>
  !current || (current.group === group && current.id !== id);

export const dropEdge = (event: DragEvent<HTMLElement>): 'before' | 'after' => {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
};

export const readDragPayload = (event: DragEvent<HTMLElement>, group: string, targetId: string) => {
  try {
    const payload = JSON.parse(event.dataTransfer.getData('application/x-pitchcrew-queue')) as {
      group?: string;
      id?: string;
    };
    if (payload.group !== group || !payload.id || payload.id === targetId) return null;
    return payload.id;
  } catch {
    return null;
  }
};
