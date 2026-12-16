import { ListFilter } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@pitchcrew/design-system/dropdown-menu';
import { narrowings, scopes, useSidebarState, type Narrowing } from './state.ts';

const scopeLabels = { All: 'Jobs and chats', Jobs: 'Jobs', Chats: 'Chats' } as const;

export const RowFilter = ({
  narrowing,
  narrow,
}: {
  narrowing?: Narrowing;
  narrow: (narrowing?: Narrowing) => void;
}) => {
  const scope = useSidebarState((state) => state.scope);
  const setScope = useSidebarState((state) => state.setScope);
  const active = scope !== 'All' || !!narrowing;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            className="tw-icon"
            variant="ghost"
            size="icon-sm"
            title="Filter threads"
            aria-label={active ? 'Filter threads (filtered)' : 'Filter threads'}
            data-active={active || undefined}
          />
        }
      >
        <ListFilter size={16} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="tw-filter-menu">
        {/* Each radio group is its own labelled group; nesting it in another would read twice. */}
        <DropdownMenuRadioGroup value={scope} onValueChange={setScope}>
          <DropdownMenuLabel>Show</DropdownMenuLabel>
          {scopes.map((value) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick>
              {scopeLabels[value]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={narrowing ?? 'Any'}
          onValueChange={(value: Narrowing | 'Any') => narrow(value === 'Any' ? undefined : value)}
        >
          <DropdownMenuLabel>Only</DropdownMenuLabel>
          <DropdownMenuRadioItem value="Any" closeOnClick>
            Any status
          </DropdownMenuRadioItem>
          {narrowings.map((value) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick>
              {value}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
