import { threadSettingEntries } from '@/ThreadWorkspace/settings/entries.ts';
import { useCommandState } from 'cmdk';
import { useNavigate } from '@tanstack/react-router';
import { CommandGroup } from '@pitchcrew/design-system/command';
import { settingsSections } from '@/SettingsPage/constants.ts';
import { settingEntries } from '@/SettingsPage/search.ts';
import type { NavigationCommandsProps, SettingsCommandsProps } from '../types.ts';
import { threadSettingsViews } from '../constants.ts';
import { preferenceCommands } from '../preference-commands.ts';
import { PaletteItem } from './PaletteItem.tsx';
import { settingDestination } from '@/SettingsPage/destination.ts';

/**
 * Settings: appearance, sidebar, runtime, data and update commands, then, once two letters are
 * typed, every setting by name, opening its exact section.
 */
export const SettingsCommands = (props: SettingsCommandsProps & NavigationCommandsProps) => {
  const query = useCommandState((state) => state.search);
  const navigate = useNavigate();
  const commands = preferenceCommands(props);
  return (
    <CommandGroup heading="Settings">
      {props.threadWorkspace &&
        threadSettingsViews.map((view) => (
          <PaletteItem
            key={view.id}
            value={`Settings ${view.title}`}
            keywords={['open', view.context]}
            icon={view.icon}
            label={`Settings › ${view.title}`}
            context={view.context}
            onSelect={props.run(() => props.onNavigate(view.id))}
          />
        ))}
      {commands.map(({ action, ...item }) => (
        <PaletteItem key={item.value} {...item} onSelect={props.run(action)} />
      ))}
      {query.trim().length < 2
        ? null
        : (props.threadWorkspace ? threadSettingEntries : settingEntries).map((entry) => {
            const section = settingsSections.find((item) => item.id === entry.section)!;
            return (
              <PaletteItem
                key={entry.target}
                value={`Settings ${entry.label}`}
                keywords={entry.keywords}
                icon={section.icon}
                label={entry.label}
                context={section.label}
                onSelect={props.run(() => {
                  void navigate(settingDestination(entry));
                })}
              />
            );
          })}
    </CommandGroup>
  );
};
