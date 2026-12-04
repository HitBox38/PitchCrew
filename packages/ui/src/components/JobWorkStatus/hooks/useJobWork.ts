import { jobWorkState } from '../helpers.ts';
import type { Card, Run, WorkQueueView } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { cardIndex } from '@/lib/card-index.ts';

const queues = cardIndex<WorkQueueView>();
const runs = cardIndex<Run>((run) => run.status === 'running' && !run.reviewSeatReservation);

export const useJobWork = (card: Card) => {
  const pending = useWorkspaceStore((state) => state.pendingJobActions[card.id]?.[0]);
  const queue = useWorkspaceStore((state) => {
    const list = state.data?.queue?.queues;
    return list && queues(list).get(card.id);
  });
  const run = useWorkspaceStore((state) =>
    state.data ? runs(state.data.runs).get(card.id) : undefined,
  );
  return jobWorkState(card, pending, queue, run);
};
