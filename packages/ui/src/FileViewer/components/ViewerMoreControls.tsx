import {
  ClipboardCopy,
  Copy,
  Ellipsis,
  PanelLeft,
  RotateCw,
  TextCursor,
  WrapText,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from '@pitchcrew/design-system/dropdown-menu';
import { useMediaQuery } from '@/hooks/useMediaQuery.ts';
import type { FileViewerModel } from '../hooks/useFileViewer.ts';
import { moreControlItems, type MoreControlAction } from '../more-controls.ts';

const controlIcons: Record<MoreControlAction, { Icon: LucideIcon; size: number }> = {
  rotate: { Icon: RotateCw, size: 16 },
  thumbnails: { Icon: PanelLeft, size: 16 },
  copySelection: { Icon: TextCursor, size: 15 },
  copyAll: { Icon: ClipboardCopy, size: 15 },
  copySource: { Icon: Copy, size: 15 },
  wrap: { Icon: WrapText, size: 15 },
};

export const ViewerMoreControls = ({ model }: { model: FileViewerModel }) => {
  const { file, settings, change } = model;
  // Phones have no room for a thumbnail column beside the page.
  const phone = useMediaQuery('(width < 48rem)');
  const items = moreControlItems(file, settings, phone);
  const handlers: Record<MoreControlAction, () => void> = {
    rotate: () => change({ rotation: (settings.rotation + 90) % 360 }),
    thumbnails: () => change({ thumbnails: !settings.thumbnails }),
    copySelection: model.copySelection,
    copyAll: model.copyAll,
    copySource: model.copySource,
    wrap: () => change({ wrap: !settings.wrap }),
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button size="sm" variant="ghost" aria-label="More file controls" />}
      >
        <Ellipsis size={17} />
        <span className="file-more-label">More</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {items.map(({ id, label }) => {
            const { Icon, size } = controlIcons[id];
            return (
              <DropdownMenuItem key={id} onClick={handlers[id]}>
                <Icon size={size} /> {label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
