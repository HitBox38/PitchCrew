import { memo } from 'react';
import { useDraggable } from '@dnd-kit/react';
import { canDragJob } from '@/BoardPage/helpers.ts';
import { JobMenuTrigger } from '@/BoardPage/components/JobActionsMenu/components/JobMenuTrigger.tsx';
import { JobCardSurface } from '@/components/JobCard/components/JobCardSurface.tsx';
import { sameBoardJob, type BoardJobProps } from '../board-job.ts';
import { ClayJobCard } from './ClayJobCard.tsx';

/**
 * Clay job card with the board's drag, context menu and actions menu on one Motion surface,
 * rendered again only when something it shows changed (see sameBoardJob).
 */
export const ClayDraggableJob = memo(
  ({ card, signal, data, working, dragging, onOpen }: BoardJobProps) => {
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
  },
  sameBoardJob,
);
