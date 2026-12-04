import type { Card, Snapshot } from '@pitchcrew/core';
import { canDragJob } from '@/BoardPage/helpers.ts';
import type { JobSignal } from './signals.ts';

export type BoardJobProps = {
  card: Card;
  signal: JobSignal;
  data: Snapshot;
  working: boolean;
  dragging: boolean;
  onOpen: (id: string) => void;
};

/** The snapshot parts a board card reads while rendering (ClayJobCard); add any new one here. */
export const boardJobReads = ['roles', 'approvals'] as const;

/**
 * Whether a board card would render the same. The store and `jobSignals` keep unchanged data and
 * signals by reference, so references are enough. Queued and pending work comes from the store
 * (useJobWork), and runs matter only through whether this job can be dragged.
 */
export const sameBoardJob = (a: BoardJobProps, b: BoardJobProps) =>
  a.card === b.card &&
  a.signal === b.signal &&
  a.working === b.working &&
  a.dragging === b.dragging &&
  a.onOpen === b.onOpen &&
  boardJobReads.every((key) => a.data[key] === b.data[key]) &&
  canDragJob(a.card, a.data) === canDragJob(b.card, b.data);
