import { cardLifecycle, workflowSeat, type AgentTask, type Card, type Role } from '@pitchcrew/core';
import { newerPacketReason, newerPacketSaved } from './queue/packet-version.ts';
import type { CrewContext } from './types.ts';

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

/** Apply at dispatch so a Writer can still be queued behind work that makes the job draftable. */
export const queuedWorkflowStateSkip = (
  role: Pick<Role, 'id' | 'workflow'>,
  card: Pick<Card, 'state' | 'packet'>,
  task?: Pick<AgentTask, 'queuedCardState'>,
): string | undefined => {
  const settled = workflowStateSkip(role, card);
  if (settled) return settled;
  // Old follow-ups lack enqueue context, so review can still release them with saved blockers.
  if (
    task &&
    (!task.queuedCardState || task.queuedCardState === 'in_review') &&
    writerAwaitsReview(role, card)
  )
    return undefined;
  if (
    workflowSeat(role) === 'writer' &&
    card.state !== 'lead' &&
    card.state !== 'drafting' &&
    !cardLifecycle.is('draftable', card.state)
  )
    return `The queued draft was skipped because the job status is ${card.state.replaceAll('_', ' ')}.`;
  return undefined;
};

export const queuedTaskSkip = (
  context: CrewContext,
  role: Role,
  card: Card,
  task: AgentTask,
): string | undefined => {
  const skip = queuedWorkflowStateSkip(role, card, task);
  if (skip || workflowSeat(role) !== 'writer' || card.state === 'lead' || card.state === 'drafting')
    return skip;
  return newerPacketSaved(context, card, 'task', task.id) ? newerPacketReason : undefined;
};
