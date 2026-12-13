import type { ChatViewModel } from '@/ChatView/types.ts';
import { Columns3 } from 'lucide-react';
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@pitchcrew/design-system/dropdown-menu';

export const ThreadWidth = ({ chat }: { chat: ChatViewModel }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>
      <Columns3 /> Reading width
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent>
      <DropdownMenuRadioGroup value={chat.width} onValueChange={chat.setWidth}>
        <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="wide">Wide</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="full">Full width</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuSubContent>
  </DropdownMenuSub>
);
