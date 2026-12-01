import { cardLifecycle, workflowSeat, type Card, type Role } from '@pitchcrew/core';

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

/** Apply at dispatch so a Writer can still be queued behind work that makes the job draftable. */
export const queuedWorkflowStateSkip = (
  role: Pick<Role, 'id' | 'workflow'>,
  card: Pick<Card, 'state'>,
): string | undefined => {
  if (
    workflowSeat(role) === 'writer' &&
    card.state !== 'lead' &&
    card.state !== 'drafting' &&
    !cardLifecycle.is('draftable', card.state)
  )
    return `The queued draft was skipped because the job status is ${card.state.replaceAll('_', ' ')}.`;
  return workflowStateSkip(role, card);
};
