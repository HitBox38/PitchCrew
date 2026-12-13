import { useMemo } from 'react';
import { useThreadFrame } from '../context.ts';
import { readyLine, type LineEntry } from '@/lib/ready-line.ts';
import { attentionOrder } from '@/lib/attention.ts';
import type { ThreadRow } from '../threads.ts';

export const useWaitingLine = () => {
  const {
    app: { data, attention },
  } = useThreadFrame();
  const { queue, roles, runtimes, runtimeMaintenance, conversations } = data;
  return useMemo(
    () => readyLine({ queue, roles, runtimes, runtimeMaintenance, conversations }, attention),
    [queue, roles, runtimes, runtimeMaintenance, conversations, attention],
  );
};

// Only the Active shelf changes order. Search, pin order, and the scheduler are independent.
export const orderActive = (rows: ThreadRow[], line: LineEntry[]) => {
  const ready = new Map(line.map(({ queue }, index) => [queue.id, index]));
  const position = (row: ThreadRow) =>
    ready.get(row.card ? row.key : 'conversation:' + row.preferred?.id) ?? ready.size;
  return rows.toSorted((a, b) => {
    const first = a.asks[0];
    const second = b.asks[0];
    if (first && second) return attentionOrder(first, second);
    if (first || second) return first ? -1 : 1;
    // Rows with no work in line keep buildThreads' most recently updated order.
    return position(a) - position(b);
  });
};
