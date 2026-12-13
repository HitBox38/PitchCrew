import { MobileJobItems } from '../jobs/MobileJobItems.tsx';
import { Ellipsis, Activity, Users } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@pitchcrew/design-system/dropdown-menu';
import { WorkspaceHeaderActions } from '@/App/components/WorkspaceHeaderSlots.tsx';
import { useThreadFrame } from '../context.ts';

export const DraftActions = ({ options }: { options: () => void }) => {
  const { inspect } = useThreadFrame();
  return (
    <WorkspaceHeaderActions>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Conversation options"
              title="Conversation options"
            />
          }
        >
          <Ellipsis size={16} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <MobileJobItems />
          <DropdownMenuItem onClick={options}>
            <Users />
            Name and participants
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => inspect('activity')}>
            <Activity />
            Job activity
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </WorkspaceHeaderActions>
  );
};
