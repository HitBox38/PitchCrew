import type { CardState, Snapshot } from '@pitchcrew/core';
import { stateLabels } from '../lib/labels.ts';

export interface PendingJobAction {
  cardId: string;
  path: string;
  label: string;
  targetState?: CardState;
  /** The control that sent it, when that control alone shows the request (Activity's Change…). */
  control?: string;
}
/** Resolve before the first await so every job surface acknowledges the same click. */
export const pendingJobAction = (
  path: string,
  method: string,
  body: unknown,
  data: Snapshot | null,
): PendingJobAction | null => {
  if (method === 'GET') return null;
  const input = body as { cardId?: string; state?: CardState; method?: string } | undefined;
  const cardPath = /^\/cards\/([^/]+)\/(.+)$/.exec(path);
  const cancelledRun = /^\/runs\/([^/]+)\/cancel$/.exec(path);
  const resolved = /^\/submissions\/([^/]+)\/resolve$/.exec(path);
  const submitted = /^\/approvals\/([^/]+)\/submit$/.exec(path);
  const cardId =
    cardPath?.[1] ??
    (path === '/queue/actions' ? input?.cardId : undefined) ??
    // A just-started run may be listed only in stream activity, as the job's Cancel sees it.
    (cancelledRun
      ? [...(data?.runs ?? []), ...(data?.activityRuns ?? [])].find(
          (run) => run.id === cancelledRun[1],
        )?.cardId
      : null) ??
    (resolved
      ? data?.cards.find((card) =>
          card.submissionAttempts?.some((attempt) => attempt.id === resolved[1]),
        )?.id
      : null) ??
    (submitted ? data?.approvals.find((approval) => approval.id === submitted[1])?.cardId : null);
  if (!cardId) return null;
  const operation = cardPath?.[2];
  const targetState = operation === 'move' || operation === 'status' ? input?.state : undefined;
  const label = targetState
    ? `Moving to ${stateLabels[targetState]}…`
    : cancelledRun
      ? 'Stopping agent…'
      : operation === 'application-context/extract'
        ? 'Starting source extraction…'
        : operation === 'application-form/inspect'
          ? 'Starting form inspection…'
          : operation === 'approval'
            ? 'Preparing and checking documents…'
            : path === '/queue/actions' ||
                operation === 'run' ||
                (submitted && input?.method === 'agent')
              ? 'Starting agent…'
              : 'Saving job…';
  return { cardId, path, label, targetState };
};
