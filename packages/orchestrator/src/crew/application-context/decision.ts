import { assertExtractedContext } from '@pitchcrew/board';
import { applicationFormIsCurrent, inspectedApplicationForm, type Card } from '@pitchcrew/core';
import { createHash } from 'node:crypto';

export const briefDecision = (card: Card) => {
  let saved;
  try {
    saved = assertExtractedContext(card);
  } catch {
    return null;
  }
  if (
    saved.confirmedAt &&
    saved.confirmedRevision === saved.revision &&
    applicationFormIsCurrent(card)
  )
    return null;

  const { brief, requirements, flagged } = saved;
  const form =
    inspectedApplicationForm(card) ??
    (saved.form?.status === 'manual' ? saved.form : undefined) ??
    (card.url ? { status: 'manual' as const } : undefined);
  const context = { brief, requirements, flagged, form };
  const decisionId = createHash('sha256')
    .update(JSON.stringify([card.id, saved.revision, saved.createdAt, context]))
    .digest('hex');
  const authorizationMessage =
    `Confirm application brief ${decisionId}` +
    (form?.status === 'manual' ? ' and check the application form myself' : '');
  return {
    decisionId,
    authorizationMessage,
    input: { sourceRevision: saved.sourceRevision, expectedRevision: saved.revision, context },
  };
};

export const isBriefAuthorization = (content: string) =>
  /^Confirm application brief [a-f0-9]{64}( and check the application form myself)?$/.test(content);
