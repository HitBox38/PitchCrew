import { modKey } from '@/shortcuts.ts';
import { Search, SquarePen, X } from 'lucide-react';
import { useThreadFrame } from '../context.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import type { ThreadRow } from '../threads.ts';
import { RowFilter, type Filter } from './RowFilter.tsx';
export const ThreadSearch = ({
  query,
  setQuery,
  filter,
  setFilter,
  filtered,
  clear,
}: {
  query: string;
  setQuery: (s: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  filtered: ThreadRow[];
  clear: () => void;
}) => {
  const { app, open } = useThreadFrame();
  return (
    <div className="tw-search">
      <label>
        <Search size={16} />
        <input
          type="text"
          id="tw-search"
          aria-label="Search threads"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') clear();
            if (event.key === 'Enter' && filtered.length) {
              event.preventDefault();
              void open(filtered[0]);
              setQuery('');
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              document.querySelector<HTMLElement>('.tw-link')?.focus();
            }
          }}
        />
      </label>
      {query ? <ThreadIcon icon={X} label="Clear search" onClick={() => setQuery('')} /> : null}
      <RowFilter value={filter} change={setFilter} />
      <ThreadIcon
        icon={SquarePen}
        label="New job project"
        hint={modKey + 'Shift N'}
        onClick={() => app.setAdd(true)}
      />
    </div>
  );
};
