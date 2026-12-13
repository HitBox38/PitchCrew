import { useCallback, useMemo, useState } from 'react';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { useNow } from '@/ClayInterface/hooks/useNow.ts';
import { useHistorySearch } from '@/ConversationNavigation/hooks/useHistorySearch.ts';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';
import { searchRows, shelfFor, shelfNames, type ThreadRow } from '../threads.ts';
import { orderActive, useWaitingLine } from './active-order.ts';
import { ThreadShelf } from './ThreadShelf.tsx';
import { ThreadSearch } from './Search.tsx';
import type { Filter } from './RowFilter.tsx';
import { ThreadLink } from './ThreadLink.tsx';

export const ThreadList = () => {
  const { source, rows, current, chat } = useThreadFrame();
  const line = useWaitingLine();
  const [choice, setFilter] = useState<Filter>();
  const [query, setQuery] = useState('');
  const inChat = !!current && !current.card;
  const filter = choice ?? (query.trim() ? 'All' : inChat ? 'Chats' : 'Jobs');
  const { matches, error } = useHistorySearch(query, source.messageHistory?.revision);
  const positions = usePlacements((state) => state.positions);
  const now = useNow();
  const workingShelf = useDevicePreferences((s) => s.workingShelf);
  const filtered = useMemo(
    () =>
      searchRows(rows, source, query, matches).filter(
        (row) =>
          filter === 'All' ||
          (filter === 'Jobs'
            ? !!row.card || (!query.trim() && shelfFor(row, positions[row.key], now) === 'Pinned')
            : filter === 'Chats'
              ? !row.card
              : filter === 'Unread'
                ? row.unread
                : row.asks.length > 0),
      ),
    [rows, source, query, matches, filter, positions, now],
  );
  const groups = useMemo(() => {
    const groups = new Map(shelfNames.map((name) => [name, [] as ThreadRow[]]));
    for (const row of filtered)
      groups.get(shelfFor(row, positions[row.key], now, workingShelf))!.push(row);
    groups.set('Active', orderActive(groups.get('Active')!, line));
    return groups;
  }, [filtered, positions, now, workingShelf, line]);
  const searching = !!query.trim() || filter !== 'Jobs';
  const afterOpen = useCallback(() => setQuery(''), []);
  const clear = useCallback(() => {
    setQuery('');
    setFilter(undefined);
  }, []);
  return (
    <>
      <ThreadSearch {...{ query, setQuery, filter, setFilter, filtered, clear }} />
      <nav className="tw-list" aria-label="Threads">
        {error && (
          <p role="alert" className="tw-list-note">
            {error}
          </p>
        )}
        {searching && (
          <div className="tw-results">
            <output>
              {filtered.length} · {filter}
            </output>
            <button
              type="button"
              onClick={inChat && !query && !choice ? () => setFilter('Jobs') : clear}
            >
              {inChat && !query && !choice ? 'Show jobs' : 'Clear'}
            </button>
          </div>
        )}
        {!filtered.length ? (
          <p className="tw-list-note">
            {searching ? 'No matching threads.' : 'Add a job to start your first thread.'}
          </p>
        ) : null}
        {searching
          ? filtered.map((row) => (
              <ThreadLink
                selected={current?.key === row.key}
                active={current?.key === row.key ? chat?.id : undefined}
                row={row}
                now={now}
                key={row.key}
                onOpen={query.trim() ? afterOpen : undefined}
              />
            ))
          : shelfNames.map((name) => (
              <ThreadShelf key={name} name={name} rows={groups.get(name)!} now={now} />
            ))}
      </nav>
    </>
  );
};
