import { Check, ListFilter } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@pitchcrew/design-system/dropdown-menu';

const filters = ['All', 'Jobs', 'Chats', 'Unread', 'Needs you'] as const;
export type Filter = (typeof filters)[number];
export const RowFilter = ({
  value,
  change,
}: {
  value: Filter;
  change: (filter: Filter) => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger
      render={
        <Button
          className="tw-icon"
          variant="ghost"
          size="icon-sm"
          title="Filter threads"
          aria-label="Filter threads"
          aria-pressed={value !== 'Jobs'}
        />
      }
    >
      <ListFilter size={16} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      {filters.map((filter) => (
        <DropdownMenuItem key={filter} onClick={() => change(filter)}>
          {filter === value ? <Check /> : null}
          {filter}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);
