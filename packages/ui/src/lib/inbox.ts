import { computerApprovalLifecycle } from '@pitchcrew/core/lifecycles';
import { formChoiceIsCurrent } from '@pitchcrew/core/form-requirements';
import type { Approval, ComputerApproval, Snapshot } from '@pitchcrew/core';
export const packetNeedsAction = (approval: Approval, cards?: Snapshot['cards']) => {
  if (approval.status === 'rejected') return false;
  if (!cards) return ['pending', 'approved'].includes(approval.status);
  const card = cards.find((item) => item.id === approval.cardId);
  if (!card || card.state !== 'awaiting_approval') return false;
  if (approval.contextRevision !== card.applicationContext?.revision) return false;
  if (
    card.formAssessments?.length &&
    !formChoiceIsCurrent(card) &&
    !card.submissionAttempts?.some(
      (attempt) => attempt.exportApprovalId === approval.id && attempt.status === 'uncertain',
    )
  )
    return false;
  return JSON.stringify(approval.packet) === JSON.stringify(card.packet);
};

/**
 * A browser request waiting on the user: asked, or approved by them and not yet carried out. The
 * server's automatic approvals (a browser mode or a task site grant) are created approved and were
 * never the user's decision, so they never wait on them.
 */
export const browserNeedsAction = (approval: Pick<ComputerApproval, 'status' | 'automatic'>) =>
  !approval.automatic && computerApprovalLifecycle.is('open', approval.status);
