import type { AgentTask } from '@pitchcrew/core';
import { useEffect, useState } from 'react';
import { loadTaskContents, type TaskContents } from '../api.ts';

type Result = { ids: string; attempt: number; contents: TaskContents | null };

export const useTaskContents = (tasks: readonly AgentTask[]) => {
  const ids = tasks
    .filter((task) => task.contentDeferred && !task.error)
    .map(({ id }) => id)
    .join(',');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    void loadTaskContents(ids, controller.signal).then(
      (contents) => {
        if (!controller.signal.aborted) setResult({ ids, attempt, contents });
      },
      () => {
        if (!controller.signal.aborted) setResult({ ids, attempt, contents: null });
      },
    );
    return () => controller.abort();
  }, [ids, attempt]);
  const current = result?.ids === ids && result.attempt === attempt ? result : undefined;
  return {
    contents: current?.contents,
    loading: !!ids && !current,
    retry: current?.contents === null ? () => setAttempt((previous) => previous + 1) : undefined,
  };
};
