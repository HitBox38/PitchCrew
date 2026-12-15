import { assertConfirmedContext, assertReviewedContext, type Board } from '@pitchcrew/board';
import {
  parseFormAnswers,
  resolvedFormAnswers,
  reviewedRadio,
  type BrowserSnapshot,
  type Card,
} from '@pitchcrew/core';
import type { ActionTarget } from './access-modes.ts';
import { bodyText, readProfile } from '@pitchcrew/packet';
const textValues = (text: string) => {
  const plain = bodyText(text).replace(/^\s*(?:#{1,6}|[-*+])\s+/gm, '');
  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return [
    plain,
    ...plain.split(/\n\s*\n/),
    ...lines,
    ...lines.flatMap((line) => (line.includes(':') ? [line.slice(line.indexOf(':') + 1)] : [])),
  ]
    .map(normalizedValue)
    .filter(Boolean);
};
/** Exact complete answers/paragraphs/lines, not arbitrary substrings of source text. */
const applicationSources = async (board: Board, directory: string, cardId: string) => {
  const { revision } = assertConfirmedContext(board.get<Card>('card', cardId));
  const profile = await readProfile(directory);
  const card = board.get<Card>('card', cardId);
  const context = assertConfirmedContext(card);
  if (context.revision !== revision)
    throw new Error('Application context changed while checking form values.');
  const values = context.requirements
    .filter((requirement) => requirement.answer)
    .map((requirement) => normalizedValue(requirement.answer));
  for (const file of profile) values.push(...textValues(file.content));
  const answers = context.requirements.map(({ question, answer }) => ({ question, answer }));
  if (card.packet && card.packetReview?.contextRevision === context.revision) {
    assertReviewedContext(card);
    answers.push(...parseFormAnswers(card.packet.formAnswers));
    for (const document of [card.packet.resume, card.packet.coverLetter, card.packet.formAnswers])
      values.push(...textValues(document));
  }
  return { values, answers };
};

/** Parsed field answers also apply at submission. Keep them out of unrelated checkbox grants. */
export const applicationValues = async (board: Board, directory: string, cardId: string) => {
  const { values, answers } = await applicationSources(board, directory, cardId);
  for (const answer of resolvedFormAnswers(answers).values()) values.push(normalizedValue(answer));
  return [...new Set(values)];
};

export const normalizedValue = (value: string) =>
  value.normalize('NFKC').replace(/\s+/g, ' ').trim();

export const reviewedChoices = async (
  board: Board,
  directory: string,
  cardId: string,
  choices: readonly ActionTarget[],
  page: Pick<BrowserSnapshot, 'controls' | 'uninspected'>,
  frame?: string,
) => {
  const { values, answers } = await applicationSources(board, directory, cardId);
  const fields = page.controls ?? [];
  return choices.every((choice) => {
    if (choice.radioSelector === undefined)
      return [choice.name, ...choice.names, choice.value].some(
        (value) => !!normalizedValue(value) && values.includes(normalizedValue(value)),
      );
    if (choice.radioSelector === null) return false;
    // An opaque value (often "on") or a different question's answer cannot authorize a radio.
    const field = fields.find(
      (item) => item.frame === frame && item.selector === choice.radioSelector,
    );
    if (!field || page.uninspected?.some((note) => note.startsWith('More than 100 controls')))
      return false;
    return (
      reviewedRadio(fields, field.label, answers, choice.value) === field &&
      choice.names.length > 0 &&
      choice.names.every((name) => normalizedValue(name) === normalizedValue(field.options[0]!))
    );
  });
};
