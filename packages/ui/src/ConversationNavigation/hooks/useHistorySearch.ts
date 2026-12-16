import { api } from '@/api.ts';
import { useEffect, useState } from 'react';

const noMatches: string[] = [];

export const useHistorySearch = (query: string, revision?: string) => {
  const [result, setResult] = useState<{ query: string; threads: string[] }>({
    query: '',
    threads: [],
  });
  const [error, setError] = useState({ query: '', message: '' });
  useEffect(() => {
    if (!query.trim() || revision === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setError({ query: '', message: '' });
      void api<{ threads: string[] }>(
        `/conversations/search?q=${encodeURIComponent(query.trim())}`,
        'GET',
        undefined,
        controller.signal,
      )
        .then(({ threads }) => setResult({ query, threads }))
        .catch((failure) => {
          if (!controller.signal.aborted)
            setError({
              query,
              message: failure instanceof Error ? failure.message : 'Could not search messages.',
            });
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, revision]);
  // An error belongs to the query that failed; a new or cleared search shows none.
  const failed = !!query.trim() && error.query === query;
  return {
    matches: result.query === query ? result.threads : noMatches,
    error: failed ? error.message : '',
    /** Saved history is still being searched for this query. */
    pending: !!query.trim() && revision !== undefined && result.query !== query && !failed,
  };
};
