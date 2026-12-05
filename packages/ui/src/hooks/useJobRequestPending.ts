import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

/**
 * Whether a job request whose path matches is in flight. Job actions leave the workspace-wide
 * `working` flag alone, so controls that are alternatives to one another (two resolutions of one
 * submission, two outcome moves, the lesson form) use this to wait for each other.
 */
export const useJobRequestPending = (matches: (path: string) => boolean): boolean =>
  useWorkspaceStore((state) =>
    Object.values(state.pendingJobActions).some((entries) =>
      entries.some((entry) => matches(entry.path)),
    ),
  );
