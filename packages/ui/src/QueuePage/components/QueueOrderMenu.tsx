import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Ellipsis, Pause } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@pitchcrew/design-system/dropdown-menu';
import type { QueueMoves } from '../types.ts';

/** Touch and pointer equivalents of dragging a waiting queue, plus optional Pause. */
export const QueueOrderMenu = ({
  title,
  moves,
  onPause,
  disabled = false,
}: {
  title: string;
  moves: QueueMoves;
  onPause?: () => void;
  disabled?: boolean;
}) => {
  const hasOrder = Object.values(moves).some(Boolean);
  if (!hasOrder && !onPause) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" className="queue-menu-trigger" />}
        aria-label={onPause ? `Queue actions for ${title}` : `Order of ${title}`}
        disabled={disabled}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Queue order">
        {hasOrder ? <QueueMoveItems moves={moves} /> : null}
        {hasOrder && onPause ? <DropdownMenuSeparator /> : null}
        {onPause ? (
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={disabled} onClick={onPause}>
              <Pause size={14} />
              Pause queue
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
export const QueueMoveItems = ({ moves }: { moves: QueueMoves }) => {
  const items = [
    ['Move to top', ArrowUpToLine, moves.makeNext],
    ['Move up', ArrowUp, moves.up],
    ['Move down', ArrowDown, moves.down],
    ['Move to end', ArrowDownToLine, moves.toEnd],
  ] as const;
  const hasOrder = items.some(([, , run]) => run);
  return hasOrder ? (
    <DropdownMenuGroup>
      {items.map(([label, Icon, run]) =>
        run ? (
          <DropdownMenuItem key={label} onClick={run}>
            <Icon size={14} />
            {label}
          </DropdownMenuItem>
        ) : null,
      )}
    </DropdownMenuGroup>
  ) : null;
};
