import { api } from '@/api.ts';
import { useEffect, useState } from 'react';

const noMatches: string[] = [];

export const useHistorySearch = (query: string, revision?: string) => {
  const [result, setResult] = useState<{ query: string; threads: string[] }>({
    query: '',
    threads: [],
  });
  // An error belongs to the search that failed: its query against one revision of history.
  const [error, setError] = useState<{ query: string; revision?: string; message: string }>({
    query: '',
    message: '',
  });
  // Coming back to a query searches it again, so its old error goes until that search answers.
  const [asked, setAsked] = useState(query);
  if (asked !== query) {
    setAsked(query);
    if (error.query === query) setError({ query: '', message: '' });
  }
  useEffect(() => {
    if (!query.trim() || revision === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ threads: string[] }>(
        `/conversations/search?q=${encodeURIComponent(query.trim())}`,
        'GET',
        undefined,
        controller.signal,
      )
        .then(({ threads }) => {
          setResult({ query, threads });
          setError((last) => (last.query === query ? { query: '', message: '' } : last));
        })
        .catch((failure) => {
          if (!controller.signal.aborted)
            setError({
              query,
              revision,
              message: failure instanceof Error ? failure.message : 'Could not search messages.',
            });
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, revision]);
  // A new query, a retry against newer history or a cleared search shows no old error.
  const failed = !!query.trim() && error.query === query && error.revision === revision;
  return {
    matches: result.query === query ? result.threads : noMatches,
    error: failed ? error.message : '',
    /**
     * Saved history is still being searched for this query. A refresh after new messages keeps the
     * last matches and is not pending, so an active conversation never makes the results flicker.
     */
    pending: !!query.trim() && revision !== undefined && result.query !== query && !failed,
  };
};
