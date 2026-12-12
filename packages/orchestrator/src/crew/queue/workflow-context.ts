import { assertApplicationRuntime } from '../application-context/runtime.ts';
import { writerAwaitsReview } from '../workflow-state.ts';
import { assertConfirmedContext, assertExtractedContext } from '@pitchcrew/board';
import {
  cardLifecycle,
  workflowSeat,
  type Card,
  type ChatRequest,
  type Role,
  type RuntimeInfo,
} from '@pitchcrew/core';

/** Missing user-owned prerequisites hold work; they are not runtime failures. */
export const workflowContextProblem = (
  role: Role,
  card: Card,
  runtimes: readonly RuntimeInfo[],
  preparingDraft = false,
): string => {
  const seat = workflowSeat(role);
  if (seat === 'chat') return '';
  try {
    assertApplicationRuntime(role, runtimes);
    if (preparingDraft) return '';
    if (seat === 'scout') assertExtractedContext(card);
    else assertConfirmedContext(card);
    if (writerAwaitsReview(role, card))
      return 'Waiting for Reviewer to save blocking corrections. Run Review packet to resolve this.';
    return seat === 'writer' && card.state === 'lead' ? 'Shortlist this job before drafting.' : '';
  } catch (error) {
    return error instanceof Error ? error.message : 'Confirm the application brief.';
  }
};

export const needsFirstDraftBrief = (card: Card): boolean => {
  if (
    card.deletedAt ||
    card.packet ||
    (card.state !== 'lead' && !cardLifecycle.is('draftable', card.state))
  )
    return false;
  try {
    assertExtractedContext(card);
    return false;
  } catch {
    return true;
  }
};

export const preparesDraftBrief = (request: ChatRequest, role: Role, card: Card): boolean =>
  (request.boardAction === 'draft' ||
    (!request.boardAction && request.mode === 'workflow' && workflowSeat(role) === 'writer')) &&
  needsFirstDraftBrief(card);
