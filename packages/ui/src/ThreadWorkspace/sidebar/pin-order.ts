import { useMemo } from 'react';
import { create } from 'zustand';
import type { DragEvent, KeyboardEvent } from 'react';
import type { ThreadRow } from '../threads.ts';

const key = 'pitchcrew-thread-pin-order-v1';
const load = () => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};
const pins = create<{ ids: string[] }>(() => ({ ids: load() }));
export const orderPins = (rows: ThreadRow[], ids: string[]) => {
  const priority = new Map(ids.map((id, i) => [id, i]));
  return [...rows].sort(
    (a, b) => (priority.get(a.key) ?? ids.length) - (priority.get(b.key) ?? ids.length),
  );
};
const move = (rows: ThreadRow[], id: string, index: number) => {
  const ids = rows.map((row) => row.key);
  const from = ids.indexOf(id);
  if (from < 0 || index < 0 || index >= rows.length || index === from) return;
  ids.splice(from, 1);
  ids.splice(index, 0, id);
  pins.setState({ ids });
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* Session only. */
  }
};

const format = 'application/x-pitchcrew-thread';
export const usePinnedRows = (rows: ThreadRow[], enabled: boolean) => {
  const ids = pins((state) => state.ids);
  return useMemo(() => {
    const ordered = enabled ? orderPins(rows, ids) : rows;
    return {
      ordered,
      drag: enabled
        ? (id: string, index: number) => ({
            draggable: true,
            title: 'Drag to reorder or press Ctrl+Shift+↑ or ↓',
            onDragStart: (event: DragEvent) => {
              event.dataTransfer.clearData();
              event.dataTransfer.setData(format, id);
              event.dataTransfer.effectAllowed = 'move';
            },
            onDragOver: (event: DragEvent) => {
              if (!event.dataTransfer.types.includes(format)) return;
              event.preventDefault();
              event.currentTarget.setAttribute('data-drop', '');
            },
            onDragLeave: (event: DragEvent) => event.currentTarget.removeAttribute('data-drop'),
            onDrop: (event: DragEvent) => {
              event.currentTarget.removeAttribute('data-drop');
              if (!event.dataTransfer.types.includes(format)) return;
              event.preventDefault();
              move(ordered, event.dataTransfer.getData(format), index);
            },
            onKeyDown: (event: KeyboardEvent) => {
              if (
                !(event.ctrlKey || event.metaKey) ||
                !event.shiftKey ||
                !['ArrowUp', 'ArrowDown'].includes(event.key)
              )
                return;
              event.preventDefault();
              move(ordered, id, index + (event.key === 'ArrowUp' ? -1 : 1));
            },
          })
        : undefined,
    };
  }, [rows, ids, enabled]);
};
