import { GripVertical } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import type { QueueMoves } from '../types.ts';

/**
 * The one reorder affordance: drag it, or focus it and use the arrow keys. Keeps the button
 * focusable during saves (`busy`) so consecutive keyboard moves never lose focus to `<body>`.
 */
export const QueueGrip = ({
  group,
  id,
  itemLabel,
  busy = false,
  moves,
  onStart,
  onEnd,
}: {
  group: string;
  id: string;
  itemLabel?: string;
  busy?: boolean;
  moves: QueueMoves;
  onStart?: () => void;
  onEnd?: () => void;
}) => (
  <Button
    variant="ghost"
    size="icon"
    className="queue-grip"
    aria-label={
      itemLabel
        ? `Reorder ${itemLabel}, drag or use arrow keys`
        : 'Drag to reorder, or use arrow keys'
    }
    aria-disabled={busy || undefined}
    draggable={!busy}
    onDragStart={(event) => {
      if (busy) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      event.dataTransfer.setData('application/x-pitchcrew-queue', JSON.stringify({ group, id }));
      event.dataTransfer.effectAllowed = 'move';
      onStart?.();
    }}
    onDragEnd={() => onEnd?.()}
    onKeyDown={(event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (busy) {
        event.preventDefault();
        return;
      }
      const move = event.key === 'ArrowUp' ? moves.up : moves.down;
      if (!move) return;
      event.preventDefault();
      move();
    }}
  >
    <GripVertical size={16} aria-hidden="true" />
  </Button>
);
