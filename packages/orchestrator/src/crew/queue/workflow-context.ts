import { assertConfirmedContext, assertExtractedContext } from '@pitchcrew/board';
import { workflowSeat, type Card, type Role } from '@pitchcrew/core';

/** Missing user-owned prerequisites hold work; they are not runtime failures. */
export const workflowContextProblem = (role: Role, card: Card): string => {
  const seat = workflowSeat(role);
  if (seat === 'chat') return '';
  try {
    if (seat === 'scout') assertExtractedContext(card);
    else assertConfirmedContext(card);
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : 'Confirm the application brief.';
  }
};
