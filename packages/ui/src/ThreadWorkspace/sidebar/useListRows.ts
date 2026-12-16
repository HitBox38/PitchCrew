import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { useHistorySearch } from '@/ConversationNavigation/hooks/useHistorySearch.ts';
import { useThreadFrame } from '../context.ts';
import { usePlacements } from '../placement.ts';
import {
  narrowRows,
  searchRows,
  shelfFor,
  shelfNames,
  type ThreadPlacement,
  type ThreadRow,
} from '../threads.ts';
import { orderActive, useWaitingLine } from './active-order.ts';
import { useSidebarState, type Narrowing } from './state.ts';

/**
 * Shelves only depend on the clock through snoozes, so the list re-sorts when the next snooze
 * ends instead of every minute.
 */
const useSnoozeClock = (positions: Record<string, ThreadPlacement>) => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const wakes = Object.values(positions).filter(
      (value): value is number => typeof value === 'number' && value > now,
    );
    if (!wakes.length) return;
    // Timers cap near 24.8 days; a later wake simply schedules again.
    const wait = Math.min(Math.min(...wakes) - Date.now() + 50, 2_147_000_000);
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(wait, 0));
    return () => window.clearTimeout(timer);
  }, [positions, now]);
  return now;
};

/**
 * What the list shows. Browsing keeps the shelves in every scope; only a search or a narrowing
 * flattens them into results. Search covers every thread, whatever the scope. Pinned rows and
 * the open thread stay visible in any scope, so choosing a scope never hides where the user is.
 */
export const useListRows = (query: string, narrowing?: Narrowing) => {
  const { source, rows, current } = useThreadFrame();
  const line = useWaitingLine();
  const scope = useSidebarState((state) => state.scope);
  const deferred = useDeferredValue(query);
  const { matches, error, pending } = useHistorySearch(deferred, source.messageHistory?.revision);
  const positions = usePlacements((state) => state.positions);
  const now = useSnoozeClock(positions);
  const workingShelf = useDevicePreferences((s) => s.workingShelf);
  const searching = !!deferred.trim();
  const flat = searching || !!narrowing;
  const visible = useMemo(() => {
    const scoped = searching
      ? rows
      : rows.filter(
          (row) =>
            scope === 'All' ||
            scope === (row.card ? 'Jobs' : 'Chats') ||
            row.key === current?.key ||
            shelfFor(row, positions[row.key], now) === 'Pinned',
        );
    const found = searchRows(scoped, source, deferred, matches);
    if (!narrowing) return found;
    // What needs the user reads in the same rank as the Active shelf and the Needs you desk.
    const narrowed = narrowRows(found, narrowing);
    return narrowing === 'Needs you' ? orderActive(narrowed, line) : narrowed;
  }, [
    rows,
    source,
    deferred,
    matches,
    narrowing,
    scope,
    searching,
    current?.key,
    positions,
    now,
    line,
  ]);
  const groups = useMemo(() => {
    if (flat) return undefined;
    const groups = new Map(shelfNames.map((name) => [name, [] as ThreadRow[]]));
    for (const row of visible)
      groups.get(shelfFor(row, positions[row.key], now, workingShelf))!.push(row);
    groups.set('Active', orderActive(groups.get('Active')!, line));
    return groups;
  }, [flat, visible, positions, now, workingShelf, line]);
  return {
    visible,
    groups,
    flat,
    scope,
    searching,
    /** What the results currently answer: the settled query and narrowing. */
    answers: deferred.trim() + ' ' + (narrowing ?? ''),
    stale: query !== deferred || pending,
    error,
    total: rows.length,
  };
};
