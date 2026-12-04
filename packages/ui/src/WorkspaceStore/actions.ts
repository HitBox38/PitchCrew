import { pendingJobAction } from './job-actions.ts';
import { api } from '@/api.ts';
import type { WorkspaceGet, WorkspaceSet, WorkspaceState } from './types.ts';
import { ActionRefreshError } from './action-errors.ts';

export const createWorkspaceActions = (
  set: WorkspaceSet,
  get: WorkspaceGet,
  refresh: () => Promise<void>,
): Pick<WorkspaceState, 'reload' | 'action' | 'act'> => {
  let pendingActions = 0;
  return {
    reload: async () => {
      try {
        await refresh();
      } catch (error) {
        set({
          error: error instanceof Error ? error.message : 'Could not connect to the daemon.',
        });
        throw error;
      }
    },
    action: async (path, method = 'POST', body, success, options) => {
      // A job's action marks only that job; `working` stays for workspace-wide work.
      const jobAction = pendingJobAction(path, method, body, get().data);
      if (jobAction && options?.control) jobAction.control = options.control;
      if (jobAction)
        set((state) => ({
          pendingJobActions: {
            ...state.pendingJobActions,
            [jobAction.cardId]: [...(state.pendingJobActions[jobAction.cardId] ?? []), jobAction],
          },
        }));
      else {
        pendingActions += 1;
        set({ working: true });
      }
      try {
        const result = await api<unknown>(path, method, body);
        try {
          await get().reload();
        } catch (error) {
          throw new ActionRefreshError(result, error);
        }
        if (success)
          set({
            toast: typeof success === 'function' ? success(result) : success,
            toastType: 'success',
          });
        return result;
      } catch (error) {
        if (options?.errorToast !== false)
          set({
            toast: error instanceof Error ? error.message : 'Action failed.',
            toastType: 'error',
          });
        throw error;
      } finally {
        if (jobAction)
          set((state) => {
            const pendingJobActions = { ...state.pendingJobActions };
            const remaining =
              pendingJobActions[jobAction.cardId]?.filter((item) => item !== jobAction) ?? [];
            if (remaining.length) pendingJobActions[jobAction.cardId] = remaining;
            else delete pendingJobActions[jobAction.cardId];
            return { pendingJobActions };
          });
        else {
          pendingActions -= 1;
          set({ working: pendingActions > 0 });
        }
      }
    },
    act: (path, method = 'POST', body, success) => {
      void get()
        .action(path, method, body, success)
        .catch(() => {});
    },
  };
};
