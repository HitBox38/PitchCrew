import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from '@pitchcrew/design-system/dropdown-menu';
import { Button } from '@pitchcrew/design-system/button';
import { Ellipsis } from 'lucide-react';
import { RowMenu } from './RowMenu.tsx';
import type { ThreadRow } from '../threads.ts';
export const RowOptions = ({ row }: { row: ThreadRow }) => (
  <DropdownMenu>
    <DropdownMenuTrigger
      render={
        <Button
          id={row.card ? 'tw-options-' + row.key : 'conversation-actions-' + row.preferred?.id}
          variant="ghost"
          size="icon-sm"
          className="tw-options"
          aria-label={'Actions for ' + row.title}
        />
      }
    >
      <Ellipsis size={15} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      <RowMenu row={row} />
    </DropdownMenuContent>
  </DropdownMenu>
);
