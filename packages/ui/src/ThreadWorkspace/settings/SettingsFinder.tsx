import { useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Command, CommandInput, CommandItem, CommandList } from '@pitchcrew/design-system/command';
import type { SettingEntry } from '@/SettingsPage/search.ts';
import { findSettings, type Destination } from './destinations.ts';

export const SettingsFinder = ({
  onChoose,
  children,
}: {
  onChoose: (section: Destination, entry?: SettingEntry) => void;
  children: ReactNode;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const results = findSettings(query);
  const clear = () => {
    setQuery('');
    input.current?.focus();
  };
  return (
    <>
      <Command
        loop
        shouldFilter={false}
        label="Search settings"
        className="thread-pref-command"
        data-results={!!query.trim() || undefined}
      >
        <div className="thread-pref-search" id="thread-settings-search">
          <CommandInput
            ref={input}
            aria-label="Search settings"
            placeholder="Search"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                clear();
              }
            }}
          />
          {query ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Clear settings search"
              onClick={clear}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <X />
            </Button>
          ) : (
            <kbd aria-hidden="true">/</kbd>
          )}
        </div>
        <CommandList
          className="thread-pref-groups"
          hidden={!query.trim()}
          label="Settings search results"
        >
          {results.length ? (
            results.map(({ section, entry, label, category }) => {
              const Icon = section.icon;
              const key = entry ? `control:${entry.target}` : `section:${section.id}`;
              return (
                <CommandItem
                  key={key}
                  value={key}
                  className="thread-pref-link"
                  onSelect={() => {
                    setQuery('');
                    onChoose(section, entry);
                  }}
                >
                  <Icon />
                  <span>
                    {label}
                    <small>{category}</small>
                  </span>
                </CommandItem>
              );
            })
          ) : (
            <output>No matching settings</output>
          )}
        </CommandList>
      </Command>
      {!query.trim() && <div className="thread-pref-groups">{children}</div>}
    </>
  );
};
