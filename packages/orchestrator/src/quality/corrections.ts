import { assertConfirmedContext, digestPacket } from '@pitchcrew/board';
import {
  approvalLifecycle,
  workflowSeat,
  type AgentTask,
  type Approval,
  type Card,
  type Packet,
  type Role,
  type WritingCorrection,
} from '@pitchcrew/core';
import type { CrewContext } from '../crew/types.ts';

export const correctableDraft = (card: Card): card is Card & { packet: Packet } =>
  !!card.packet &&
  ['in_review', 'agreed', 'awaiting_approval', 'changes_requested'].includes(card.state);

const correctionDecision =
  'The draft or its review status changed while your correction was queued. Choose Retry follow-up to apply your saved correction to the current packet, or Skip and continue.';

export const currentWritingCorrection = (
  context: CrewContext,
  card: Card,
  task: AgentTask,
  canRetryOnNewPacket = false,
) => {
  if (!task.writingCorrectionId) return undefined;
  const correction = context.board.get<WritingCorrection>(
    'writing_correction',
    task.writingCorrectionId,
  );
  if (!card.packet || correction.cardId !== card.id || correction.after)
    throw new Error('The correction draft changed. Request a fresh correction.');
  const digestChanged = digestPacket(card.id, card.packet) !== correction.packetDigest;
  if (canRetryOnNewPacket && (digestChanged || card.state !== 'changes_requested'))
    throw new Error(correctionDecision);
  if (digestChanged) throw new Error('The correction draft changed. Request a fresh correction.');
  return correction;
};

export const requestCorrectedDraft = (context: CrewContext, card: Card): void => {
  const now = new Date().toISOString();
  for (const approval of context.board.list<Approval>('approval')) {
    if (approval.cardId === card.id && approvalLifecycle.is('open', approval.status))
      context.board.record(
        'approval',
        { ...approval, status: 'rejected', decidedAt: now },
        'user',
        'Correction invalidated unused export approval',
      );
  }
  context.board.crewMove(
    { ...card, state: 'changes_requested', packetReview: undefined, updatedAt: now },
    'user',
    'Requested a corrected draft',
  );
};

/** Run inside the user's queue retry transaction so the correction stays bound to its input. */
export const retryWritingCorrection = (context: CrewContext, task: AgentTask): void => {
  if (task.error !== correctionDecision || !task.writingCorrectionId || !task.cardId) return;
  const correction = context.board.get<WritingCorrection>(
    'writing_correction',
    task.writingCorrectionId,
  );
  const card = context.board.get<Card>('card', task.cardId);
  if (!correctableDraft(card) || correction.cardId !== card.id || correction.after)
    throw new Error('A current application draft is required.');
  const writer = context.board.get<Role>('role', task.roleId);
  if (
    !writer.enabled ||
    writer.retiredAt ||
    workflowSeat(writer) !== 'writer' ||
    !context.taskPermissionsAllow(task)
  )
    throw new Error('The Writer or the originating role’s permissions changed.');
  if (card.owner || context.board.hasActiveRun(card.id))
    throw new Error('Wait for the active run to finish before retrying the correction.');
  assertConfirmedContext(card);
  context.board.record(
    'writing_correction',
    {
      ...correction,
      packetDigest: digestPacket(card.id, card.packet),
      before: { resume: card.packet.resume, coverLetter: card.packet.coverLetter },
    },
    'user',
    'Retried the saved correction on the current packet',
  );
  requestCorrectedDraft(context, card);
};
