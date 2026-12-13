import type { WorkspaceCommandsProps } from '@/CommandPalette/types.ts';
import { CommandGroup } from '@pitchcrew/design-system/command';
import { FilePlus2, MessageSquarePlus, Plus, SquarePen } from 'lucide-react';
import { modKey } from '@/shortcuts.ts';
import { PaletteItem } from './PaletteItem.tsx';

/**
 * The few everyday things to create, named by their consequence. Theme, runtime, data and update
 * commands live under Settings so they never push jobs out of view.
 */
export const WorkspaceCommands = ({
  run,
  onAddJob,
  onNewConversation,
  onNewNote,
  threadWorkspace,
}: WorkspaceCommandsProps) => (
  <CommandGroup heading="Actions">
    <PaletteItem
      value={threadWorkspace ? 'new job project add job' : 'add job new'}
      icon={threadWorkspace ? SquarePen : Plus}
      label={threadWorkspace ? 'New job project' : 'Add job'}
      shortcut={threadWorkspace ? modKey + 'Shift N' : 'N'}
      onSelect={run(onAddJob)}
    />
    <PaletteItem
      value={threadWorkspace ? 'new standalone chat conversation' : 'new conversation chat'}
      icon={MessageSquarePlus}
      label={threadWorkspace ? 'New standalone chat' : 'New conversation'}
      shortcut={threadWorkspace ? modKey + 'N' : undefined}
      onSelect={run(onNewConversation)}
    />
    <PaletteItem
      value="new note profile"
      icon={FilePlus2}
      label="New note"
      onSelect={run(onNewNote)}
    />
  </CommandGroup>
);
