import { useRef } from 'react';
import { modKey } from '@/shortcuts.ts';
import { Search, SquarePen, X } from 'lucide-react';
import { useThreadFrame } from '../context.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import type { ThreadRow } from '../threads.ts';
import { RowFilter } from './RowFilter.tsx';
import { focusList } from './keys.ts';
import { useEnterAhead } from './useEnterAhead.ts';
import type { Narrowing } from './state.ts';

// Keys that change nothing on their own keep a waiting Enter; any other key cancels it.
const held = /^(Enter|Shift|Control|Alt|AltGraph|Meta|CapsLock)$/;

export const ThreadSearch = ({
  query,
  setQuery,
  narrowing,
  narrow,
  results,
  stale,
  clear,
}: {
  query: string;
  setQuery: (s: string) => void;
  narrowing?: Narrowing;
  narrow: (narrowing?: Narrowing) => void;
  /** The flat results in their shown order, or nothing while the shelves show. */
  results?: ThreadRow[];
  /** The results still trail the typed query or its message search. */
  stale: boolean;
  clear: () => void;
}) => {
  const { app, open } = useThreadFrame();
  const input = useRef<HTMLInputElement>(null);
  const ahead = useEnterAhead(query, stale, results, open, setQuery);
  return (
    <div className="tw-search">
      <label>
        <Search size={16} aria-hidden="true" />
        <input
          type="text"
          ref={input}
          id="tw-search"
          aria-label="Search threads"
          aria-keyshortcuts="/"
          placeholder="Search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            ahead.cancel();
            setQuery(event.target.value);
          }}
          onBlur={ahead.cancel}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (!held.test(event.key)) ahead.cancel();
            if (event.key === 'Escape') {
              if (query || narrowing) clear();
              else focusList('current');
            } else if (event.key === 'Enter' && stale) ahead.arm();
            else if (event.key === 'Enter' && results?.length) {
              // Enter opens the first row shown, the same one ArrowDown would reach.
              ahead.go(results[0]);
            } else if (event.key === 'ArrowDown' || event.key === 'Enter') focusList('first');
            else return;
            event.preventDefault();
          }}
        />
        {!query && (
          <kbd className="tw-search-key" aria-hidden="true">
            /
          </kbd>
        )}
      </label>
      {query ? (
        <ThreadIcon
          icon={X}
          label="Clear search"
          onClick={() => {
            // The button leaves with the query; focus stays with the search it cleared.
            setQuery('');
            input.current?.focus();
          }}
        />
      ) : null}
      <RowFilter narrowing={narrowing} narrow={narrow} />
      <ThreadIcon
        icon={SquarePen}
        label="New job project"
        hint={modKey + 'Shift N'}
        onClick={() => app.setAdd(true)}
      />
    </div>
  );
};
