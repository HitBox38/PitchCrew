import { workflowSeat, type Card, type Role } from '@pitchcrew/core';

/** A queued workflow is no longer applicable; skip it instead of failing the job queue. */
export class StaleWorkflowError extends Error {}

/** Reviewer work on a card already in changes_requested is a no-op, not a failure. */
export const workflowStateSkip = (
  role: Pick<Role, 'id' | 'workflow'>,
  card: Pick<Card, 'state'>,
): string | undefined => {
  if (workflowSeat(role) === 'reviewer' && card.state === 'changes_requested')
    return 'The packet already has changes requested. This review was skipped.';
  return undefined;
};
