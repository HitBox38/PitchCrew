import type { Run } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { runWork } from '@/lib/run-labels.ts';

export const usePendingWork = (run: Run) =>
  useWorkspaceStore(({ data }) =>
    run.status === 'waiting' &&
    data?.userInputs?.some((q) => q.runId === run.id && q.status === 'pending')
      ? runWork(run, data)
      : null,
  );
