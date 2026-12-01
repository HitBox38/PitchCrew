import { workflowSeat, type Card, type Role } from '@pitchcrew/core';

/** A queued workflow is no longer applicable; skip it instead of failing the job queue. */
export class StaleWorkflowError extends Error {}

export const writerAwaitsReview = (
  role: Pick<Role, 'id' | 'workflow'>,
  card: Pick<Card, 'state' | 'packet'>,
): boolean => workflowSeat(role) === 'writer' && card.state === 'in_review' && !!card.packet;

export const workflowStateSkip = (
  role: Pick<Role, 'id' | 'workflow'>,
  card: Pick<Card, 'state'>,
): string | undefined => {
  const seat = workflowSeat(role);
  if (seat === 'reviewer' && card.state === 'changes_requested')
    return 'The packet already has changes requested. This review was skipped.';
  if (seat === 'writer' && (card.state === 'agreed' || card.state === 'awaiting_approval'))
    return 'The packet passed review. This revision was skipped.';
  return undefined;
};
