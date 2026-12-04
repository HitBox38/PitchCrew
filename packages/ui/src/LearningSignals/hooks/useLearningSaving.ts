import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

/** The lesson form and weight wait for this job's lesson and weight saves, and workspace work. */
export const useLearningSaving = (cardId: string) => {
  const working = useWorkspaceStore((state) => state.working);
  const saving = useJobRequestPending(
    (path) => path.startsWith(`/cards/${cardId}/lessons`) || path === `/cards/${cardId}/weight`,
  );
  return working || saving;
};
