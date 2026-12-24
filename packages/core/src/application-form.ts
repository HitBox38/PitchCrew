import { z } from 'zod';
import {
  formChoiceIsCurrent,
  inspectedFormRequirements,
  latestInspectedFormAssessment,
} from './form-requirements.ts';
import { maxFormControls, type FormAssessment } from './submissions.ts';
import type { Card } from './cards.ts';
import { formControlEvidence } from './form-constraints.ts';

const text = z.string().max(2000);
const inspectedFormSchema = z
  .object({
    status: z.literal('inspected'),
    url: text,
    fields: z
      .array(
        z
          .object({
            ...formControlEvidence,
            label: text,
            type: z.string().max(100),
            required: z.boolean(),
            visible: z.boolean(),
            disabled: z.boolean(),
            accept: text,
            options: z.array(text).max(100),
            maxLength: z.number().int().nonnegative().optional(),
            assessed: z.boolean(),
            condition: text,
            missingAnswer: text,
          })
          .strict(),
      )
      .max(maxFormControls),
    blockers: z.array(text).max(30),
    uninspected: z.array(text).max(100),
  })
  .strict();
export const applicationFormSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('manual') }).strict(),
  inspectedFormSchema,
]);
export type ApplicationForm = z.infer<typeof applicationFormSchema>;

const answerableFields = (form: ApplicationForm | undefined, question: string) => {
  if (form?.status !== 'inspected' || !question.trim()) return [];
  return form.fields.filter(
    (field) =>
      field.label === question &&
      field.visible &&
      !field.disabled &&
      field.assessed &&
      !['file', 'hidden', 'password', 'submit', 'reset', 'button'].includes(field.type),
  );
};

export const formHasQuestion = (form: ApplicationForm | undefined, question: string) => {
  const matches = answerableFields(form, question);
  if (matches.length <= 1) return matches.length === 1;
  const { choiceGroup } = matches[0]!;
  return (
    choiceGroup !== undefined &&
    matches.every(
      (field) =>
        field.choiceGroup === choiceGroup && ['radio', 'checkbox', 'toggle'].includes(field.type),
    )
  );
};

/** True when several answerable fields share this label but nothing shows they are one question. */
export const formHasUngroupedQuestion = (form: ApplicationForm | undefined, question: string) =>
  answerableFields(form, question).length > 1 && !formHasQuestion(form, question);

const validatedRequirements = (assessment: FormAssessment) =>
  inspectedFormSchema.parse(inspectedFormRequirements(assessment));

export const inspectedApplicationForm = (
  card: Pick<Card, 'formAssessments'>,
): ApplicationForm | undefined => {
  const latest = latestInspectedFormAssessment(card);
  return latest && validatedRequirements(latest);
};

export const applicationFormIsCurrent = (card: Card) =>
  formChoiceIsCurrent(card, validatedRequirements);
