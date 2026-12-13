import { api } from '@/api.ts';
import { useEffect, useState } from 'react';

const noMatches: string[] = [];

export const useHistorySearch = (query: string, revision?: string) => {
  const [result, setResult] = useState<{ query: string; threads: string[] }>({
    query: '',
    threads: [],
  });
  const [error, setError] = useState('');
  useEffect(() => {
    if (!query.trim() || revision === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setError('');
      void api<{ threads: string[] }>(
        `/conversations/search?q=${encodeURIComponent(query.trim())}`,
        'GET',
        undefined,
        controller.signal,
      )
        .then(({ threads }) => setResult({ query, threads }))
        .catch((failure) => {
          if (!controller.signal.aborted)
            setError(failure instanceof Error ? failure.message : 'Could not search messages.');
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, revision]);
  // An error belongs to the query that failed; a cleared search shows none.
  return {
    matches: result.query === query ? result.threads : noMatches,
    error: query.trim() ? error : '',
  };
};
