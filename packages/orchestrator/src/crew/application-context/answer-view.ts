import { assertConfirmedContext, assertReviewedContext } from '@pitchcrew/board';
import { formAnswerView, parseFormAnswers, type Card } from '@pitchcrew/core';

/** Only for the Submitter's read-only view. Keep stored revisions and review evidence intact. */
export const submitterCard = (card: Card): Card => {
  const brief = card.applicationContext;
  const latest = card.formAssessments?.at(-1);
  if (brief?.form?.status !== 'inspected' || !latest) return card;
  try {
    if (card.packetReview) assertReviewedContext(card);
    else assertConfirmedContext(card);
  } catch {
    // A stale inspection or review must not supply an answer.
    return card;
  }
  const answers = card.packet && card.packetReview ? parseFormAnswers(card.packet.formAnswers) : [];
  // A repeat inspection may have different notes for the same controls. Reconcile those
  // independently, keeping selectors and browser evidence out of the brief.
  const inspection = formAnswerView(
    { ...brief, form: { ...brief.form, fields: latest.fields } },
    answers,
  );
  return {
    ...card,
    applicationContext: formAnswerView(brief, answers),
    formAssessments: card.formAssessments!.with(-1, { ...latest, fields: inspection.form.fields }),
  };
};
