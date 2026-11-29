import type { Card, Snapshot } from '@pitchcrew/core';
import { useDraggable } from '@dnd-kit/react';
import { canDragJob } from '@/BoardPage/helpers.ts';
import { JobMenuTrigger } from '@/BoardPage/components/JobActionsMenu/components/JobMenuTrigger.tsx';
import { JobCardSurface } from '@/components/JobCard/components/JobCardSurface.tsx';
import type { JobSignal } from '../signals.ts';
import { ClayJobCard } from './ClayJobCard.tsx';

type ClayDraggableJobProps = {
  card: Card;
  signal: JobSignal;
  data: Snapshot;
  working: boolean;
  dragging: boolean;
  onOpen: (id: string) => void;
};

/** Clay job card with the board's drag, context menu and actions menu on one Motion surface. */
export const ClayDraggableJob = ({
  card,
  signal,
  data,
  working,
  dragging,
  onOpen,
}: ClayDraggableJobProps) => {
  const movable = !working && canDragJob(card, data);
  // Gate pointer activation instead of disabling the container and its action menu.
  const { ref, handleRef, isDragSource } = useDraggable({
    id: card.id,
    data: { label: `${card.title} at ${card.company}`, state: card.state, movable },
  });
  return (
    <div
      ref={ref}
      id={`board-job-${card.id}`}
      data-board-job={card.id}
      className="draggable-job clay-draggable-job relative"
      data-card-state={card.state}
      data-movable={movable || undefined}
      data-dragging={isDragSource || undefined}
    >
      <JobCardSurface card={card} stationary={dragging}>
        <ClayJobCard
          card={card}
          signal={signal}
          data={data}
          onOpen={onOpen}
          buttonRef={handleRef}
        />
        <JobMenuTrigger card={card} disabled={working || dragging} />
      </JobCardSurface>
    </div>
  );
};
