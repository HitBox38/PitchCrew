import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandGroup,
} from '@pitchcrew/design-system/command';
import { ListOrdered, PanelRight } from 'lucide-react';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { modKey } from '@/shortcuts.ts';
import { commandFilter } from '@/CommandPalette/helpers.ts';
import { PaletteEmpty } from '@/CommandPalette/components/PaletteEmpty.tsx';
import { PaletteItem } from '@/CommandPalette/components/PaletteItem.tsx';
import { CrewCommands } from '@/CommandPalette/components/CrewCommands.tsx';
import { RankedResults } from '@/CommandPalette/components/RankedResults.tsx';
import { WorkspaceCommands } from '@/CommandPalette/components/WorkspaceCommands.tsx';
import { useCommandPalette } from '@/CommandPalette/hooks/useCommandPalette.ts';
import { useThreadFrame } from './context.ts';

export const ThreadCommands = () => {
  const { app, draft, rows, open, card, create, inspect, toggleQueue } = useThreadFrame();
  const { openRoleChat } = useWorkspaceNavigation();
  const model = useCommandPalette({
    threadWorkspace: true,
    open: app.paletteOpen,
    onOpenChange: app.setPaletteOpen,
    cards: app.data.cards.filter((job) => !job.deletedAt),
    roles: app.data.roles,
    onNavigate: app.go,
    onOpenCard: (id) => {
      const row = rows.find((r) => r.card?.id === id);
      if (row) void open(row);
    },
    onConfigureRole: app.setRoleId,
    onChatRole: openRoleChat,
    onAddJob: () => app.setAdd(true),
    onCheckRuntimes: app.checkRuntimes,
    onTheme: app.setTheme,
    onCopyDirectory: app.copyDirectory,
  });
  return (
    <CommandDialog
      open
      onOpenChange={app.setPaletteOpen}
      commandProps={{ filter: commandFilter }}
      title="Thread commands"
      description="Find a thread, job, agent or setting."
      className="command-palette tw-palette"
      showCloseButton={false}
    >
      <CommandInput placeholder="Find threads and commands…" />
      <CommandList>
        <PaletteEmpty />
        <WorkspaceCommands {...model} onNewConversation={() => create()} />
        {(card || app.view === 'chat' || draft) && (
          <CommandGroup heading="Current thread">
            {card && (
              <PaletteItem
                label="Job tools"
                value="open job details"
                icon={PanelRight}
                onSelect={model.run(() => inspect('job'))}
              />
            )}
            <PaletteItem
              label="Toggle queue drawer"
              value="toggle queue drawer"
              icon={ListOrdered}
              shortcut={modKey + 'J'}
              onSelect={model.run(toggleQueue)}
            />
          </CommandGroup>
        )}
        <RankedResults {...model} />
        <CrewCommands {...model} />
      </CommandList>
    </CommandDialog>
  );
};
