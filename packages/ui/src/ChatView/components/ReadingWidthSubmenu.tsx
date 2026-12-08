import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@pitchcrew/design-system/dropdown-menu';
import { Columns3 } from 'lucide-react';

/** Reading width selector inside the conversation actions menu. */
export const ReadingWidthSubmenu = ({
  width,
  setWidth,
}: {
  width: string;
  setWidth: (value: string) => void;
}) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>
      <Columns3 size={14} aria-hidden="true" />
      Reading width
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent>
      <DropdownMenuRadioGroup value={width} onValueChange={setWidth}>
        <DropdownMenuRadioItem value="comfortable">Comfortable (768px)</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="wide">Wide (1024px)</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="full">Full width</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuSubContent>
  </DropdownMenuSub>
);
