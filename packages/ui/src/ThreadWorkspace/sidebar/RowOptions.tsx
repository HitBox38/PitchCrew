import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from '@pitchcrew/design-system/dropdown-menu';
import { Button } from '@pitchcrew/design-system/button';
import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, Plus } from 'lucide-react';
import { ThreadIcon } from '../ThreadIcon.tsx';
import { RowMenu } from './RowMenu.tsx';
import type { ThreadRow } from '../threads.ts';

/** The row's hover actions: a new thread for its job, and the row menu. */
export const RowActions = ({ row, onOpen }: { row: ThreadRow; onOpen?: () => void }) => {
  const navigate = useNavigate();
  const { card } = row;
  return (
    <span className="tw-actions">
      {card && (
        <ThreadIcon
          icon={Plus}
          label={'New thread for ' + card.company + ' · ' + card.title}
          onClick={() => {
            onOpen?.();
            void navigate({ to: '/', search: { job: card.id, draft: true } });
          }}
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              id={card ? 'tw-options-' + row.key : 'conversation-actions-' + row.preferred?.id}
              variant="ghost"
              size="icon-sm"
              className="tw-options"
              aria-label={'Actions for ' + (card ? card.company + ' · ' + card.title : row.title)}
            />
          }
        >
          <Ellipsis size={15} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <RowMenu row={row} onOpen={onOpen} />
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
};
