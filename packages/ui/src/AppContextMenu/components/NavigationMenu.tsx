import { viewIcons, viewTitles, workspaceViews } from '@/AppSidebar/constants.ts';
import { threadSettingsViews, threadViews } from '@/CommandPalette/constants.ts';
import { useSearch } from '@tanstack/react-router';
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@pitchcrew/design-system/context-menu';
import { Compass, Settings } from 'lucide-react';
import type { View } from '@/navigation.ts';

const classic = (['home', 'pipeline', ...workspaceViews, 'settings'] as const).map((id) => ({
  id,
  title: viewTitles[id],
  icon: viewIcons[id],
}));
const tools = threadViews.filter((item) => item.id !== 'settings');

type Props = {
  view: View | undefined;
  navigate: (view: View) => void;
  threads: boolean;
};

export const NavigationMenu = ({ view, navigate, threads }: Props) => {
  const { job, draft, section } = useSearch({ strict: false });
  const inThread = view === 'chat' || (view === 'home' && (job || draft));
  const current = threads && inThread ? undefined : view;
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Compass />
        Go to…
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Workspace pages">
        <ContextMenuGroup>
          {(threads ? tools : classic).map(({ id, icon: Icon, title }) => (
            <ContextMenuItem key={id} disabled={id === current} onClick={() => navigate(id)}>
              <Icon />
              {title}
            </ContextMenuItem>
          ))}
          {threads && (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Settings /> Settings
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Settings">
                <ContextMenuItem
                  disabled={current === 'settings' && section === 'general'}
                  onClick={() => navigate('settings')}
                >
                  <Settings /> General
                </ContextMenuItem>
                {threadSettingsViews.map(({ id, icon: Icon, title }) => (
                  <ContextMenuItem key={id} disabled={id === current} onClick={() => navigate(id)}>
                    <Icon />
                    {title}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
        </ContextMenuGroup>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
};
