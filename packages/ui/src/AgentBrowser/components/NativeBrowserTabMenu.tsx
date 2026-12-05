import type { ReactElement } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  Copy,
  Volume2,
  VolumeX,
  X,
  XSquare,
} from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@pitchcrew/design-system/context-menu';
import type { NativeBrowserState } from '@pitchcrew/core/native-browser';
import { copyText } from '@/lib/clipboard.ts';
import type { NativeBrowserModel } from '../hooks/useNativeBrowser.ts';

type NativeBrowserTab = NativeBrowserState['tabs'][number];

/** A tab's right-click menu: close tabs, move it, mute and copy its address. */
export const NativeBrowserTabMenu = ({
  model,
  tab,
  index,
  manual,
  move,
  children,
}: {
  model: NativeBrowserModel;
  tab: NativeBrowserTab;
  /** Position in the strip as shown, which can lead the native order during a move. */
  index: number;
  manual: boolean;
  move: (index: number) => void;
  children: ReactElement;
}) => {
  const tabs = model.state?.tabs ?? [];
  const close = async (ids: string[]) => {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- Each close settles its native capture before the next selection.
    for (const id of ids) await model.command({ kind: 'close-tab', tabId: id });
  };
  const others = tabs.filter((item) => item.id !== tab.id).map((item) => item.id);
  const right = tabs.slice(index + 1).map((item) => item.id);
  const web = /^https?:\/\//i.test(tab.url);
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="min-w-52" aria-label="Tab actions">
        <ContextMenuGroup>
          <ContextMenuItem disabled={!manual} onClick={() => void close([tab.id])}>
            <X />
            Close tab
          </ContextMenuItem>
          <ContextMenuItem disabled={!manual || !others.length} onClick={() => void close(others)}>
            <XSquare />
            Close other tabs
          </ContextMenuItem>
          <ContextMenuItem disabled={!manual || !right.length} onClick={() => void close(right)}>
            <ArrowRightToLine />
            Close tabs to the right
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem disabled={!manual || index === 0} onClick={() => move(index - 1)}>
            <ArrowLeft />
            Move tab left
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!manual || index >= tabs.length - 1}
            onClick={() => move(index + 1)}
          >
            <ArrowRight />
            Move tab right
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={!manual}
            onClick={() => void model.command({ kind: 'mute', muted: !tab.muted, tabId: tab.id })}
          >
            {tab.muted ? <Volume2 /> : <VolumeX />}
            {tab.muted ? 'Unmute tab' : 'Mute tab'}
          </ContextMenuItem>
          <ContextMenuItem disabled={!web} onClick={() => copyText(tab.url, 'Address copied')}>
            <Copy />
            Copy page address
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
};
