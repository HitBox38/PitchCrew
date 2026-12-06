import { useEffect, useState } from 'react';
import { api } from '@/api.ts';
import type { ConversationHistoryPage } from '@pitchcrew/core';
import { shareEqual } from '@/lib/share-equal.ts';
import { historyErrorMessage, type LoadedHistoryPage } from '../remote-history.ts';

const mergeLoadedPage = (
  last: LoadedHistoryPage | null,
  thread: string,
  anchor: string | null,
  revision: string | undefined,
  page: ConversationHistoryPage,
): LoadedHistoryPage => ({
  thread,
  anchor,
  revision,
  fetch: (last?.fetch ?? 0) + 1,
  page: shareEqual(last?.page, page),
});

const loadHistoryPage = (
  thread: string,
  anchor: string | null,
  signal: AbortSignal,
  onSuccess: (page: ConversationHistoryPage) => void,
  onFailure: (message: string) => void,
) => {
  const query = anchor ? `?anchor=${encodeURIComponent(anchor)}` : '';
  void api<ConversationHistoryPage>(
    `/conversations/${thread}/history${query}`,
    'GET',
    undefined,
    signal,
  )
    .then((page) => {
      if (!signal.aborted) onSuccess(page);
    })
    .catch((failure) => {
      if (!signal.aborted) onFailure(historyErrorMessage(failure));
    });
};

export const useRemoteHistoryPage = (
  remote: boolean,
  thread: string,
  initialAnchor: string | null,
  revision: string | undefined,
) => {
  const [anchor, selectAnchor] = useState<string | null>(initialAnchor);
  const [loaded, setLoaded] = useState<LoadedHistoryPage | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    loadHistoryPage(
      thread,
      anchor,
      controller.signal,
      (page) => {
        setError('');
        // A refetched page keeps the entries it shares with the last one, unchanged.
        setLoaded((last) => mergeLoadedPage(last, thread, anchor, revision, page));
      },
      setError,
    );
    return () => controller.abort();
  }, [remote, thread, anchor, revision, attempt]);

  const navigate = (next: string | null) => {
    setError('');
    selectAnchor(next);
    retry((value) => value + 1);
  };
  const reload = () => {
    setError('');
    retry((value) => value + 1);
  };

  return { anchor, loaded, error, navigate, reload };
};
