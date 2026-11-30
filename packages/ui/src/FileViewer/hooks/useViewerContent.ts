import { useEffect, useState } from 'react';
import { loadViewerContent } from '../api.ts';
import type { ViewerFile } from '../types.ts';

type Content = Pick<ViewerFile, 'bytes' | 'text'>;
type ContentResult = { path: string; attempt: number } & (
  | { content: Content; error?: never }
  | { content?: never; error: string }
);

export const useViewerContent = (file: ViewerFile) => {
  const path = file.contentPath;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<ContentResult>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void loadViewerContent(path, controller.signal).then(
      (content) => {
        if (!controller.signal.aborted) setResult({ path, attempt, content });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({ path, attempt, error: 'Could not load the saved attachment.' });
      },
    );
    return () => controller.abort();
  }, [path, attempt]);

  const current = path && result?.path === path && result.attempt === attempt ? result : undefined;
  return {
    file: current?.content ? { ...file, ...current.content } : file,
    loading: !!path && !current,
    error: current?.error,
    retry: () => setAttempt((previous) => previous + 1),
  };
};
