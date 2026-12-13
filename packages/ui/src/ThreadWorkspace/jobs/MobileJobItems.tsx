import { DropdownMenuItem, DropdownMenuSeparator } from '@pitchcrew/design-system/dropdown-menu';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { PanelBottom, SquareMenu } from 'lucide-react';
import { useThreadFrame } from '../context.ts';

export const MobileJobItems = () => {
  const { isMobile } = useSidebar();
  const { card, section, browser, showDetails, setDetails, queue, toggleQueue } = useThreadFrame();
  if (!card || section || !isMobile) return null;
  return (
    <>
      {!browser && (
        <DropdownMenuItem onClick={() => setDetails(!showDetails)}>
          <SquareMenu /> {showDetails ? 'Hide thread details' : 'Thread details'}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={toggleQueue}>
        <PanelBottom /> {queue ? 'Close queue drawer' : 'Queue drawer'}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
};
