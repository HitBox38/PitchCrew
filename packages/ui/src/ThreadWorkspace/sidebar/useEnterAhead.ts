import { useCallback, useEffect, useRef } from 'react';
import type { ThreadRow } from '../threads.ts';

/**
 * Enter in search opens the top match and clears the search. Typed ahead of the results, it waits
 * for them and then opens the top match for that query. Anything else the user does first cancels
 * it, so browsing or editing is never taken over.
 */
export const useEnterAhead = (
  query: string,
  stale: boolean,
  results: ThreadRow[] | undefined,
  open: (row: ThreadRow) => unknown,
  setQuery: (query: string) => void,
) => {
  const armed = useRef('');
  const go = useCallback(
    (row: ThreadRow) => {
      void open(row);
      setQuery('');
    },
    [open, setQuery],
  );
  useEffect(() => {
    if (!armed.current || stale) return;
    const wanted = armed.current;
    armed.current = '';
    if (wanted === query && results?.length) go(results[0]);
  }, [stale, query, results, go]);
  return {
    go,
    arm: () => {
      armed.current = query;
    },
    cancel: () => {
      armed.current = '';
    },
  };
};
