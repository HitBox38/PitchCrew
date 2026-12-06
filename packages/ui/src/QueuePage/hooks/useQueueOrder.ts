import { useState } from 'react';

export const useQueueOrder = <T extends { id: string }>(
  items: T[],
  commit: (id: string, beforeId: string | null) => Promise<unknown>,
) => {
  const [order, setOrder] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const orderedIds = new Set(order);
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const visible = order
    ? [
        ...order.flatMap((id) => {
          const item = itemsById.get(id);
          return item ? [item] : [];
        }),
        ...items.filter((i) => !orderedIds.has(i.id)),
      ]
    : items;
  const move = async (
    id: string,
    beforeId: string | null,
  ): Promise<'moved' | 'failed' | 'noop'> => {
    if (busy || id === beforeId) return 'noop';
    const next = visible.filter((i) => i.id !== id);
    const item = visible.find((i) => i.id === id);
    if (!item) return 'noop';
    const index = beforeId ? next.findIndex((i) => i.id === beforeId) : next.length;
    if (index < 0) return 'noop';
    next.splice(index, 0, item);
    setOrder(next.map((i) => i.id));
    setBusy(true);
    try {
      await commit(id, beforeId);
      return 'moved';
    } catch {
      /* The workspace action displays the error; layout animates back. */
      return 'failed';
    } finally {
      setOrder(null);
      setBusy(false);
    }
  };
  return { visible, busy, move };
};
