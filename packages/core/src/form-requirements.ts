import type { ApplicationForm } from './application-form.ts';
import type { Card } from './cards.ts';
import type { FormAssessment, FormControl } from './submissions.ts';

type InspectedForm = Extract<ApplicationForm, { status: 'inspected' }>;
type DeclaredConstraints = NonNullable<InspectedForm['fields'][number]['constraints']>;
const attributeKey = (attribute: DeclaredConstraints['maxLength']) =>
  attribute.status === 'declared' ? [attribute.status, attribute.value] : attribute.status;

/**
 * The renderer and daemon compare the inspected URL and control structure in a fixed key order.
 * Assessment annotations stay in the saved summary and can change between inspections.
 */
export const formRequirementKey = (
  form: Omit<InspectedForm, 'status'>,
  includeChoiceGroups = true,
) =>
  JSON.stringify([
    form.url,
    form.fields.map((field) => [
      field.label,
      field.type,
      field.required,
      field.visible,
      field.disabled,
      field.accept,
      field.options,
      field.maxLength,
      field.buttonType,
      field.optionsTotal,
      field.optionsTruncated,
      field.constraints && [
        attributeKey(field.constraints.minLength),
        attributeKey(field.constraints.maxLength),
        attributeKey(field.constraints.min),
        attributeKey(field.constraints.max),
        attributeKey(field.constraints.step),
        field.constraints.uploadSizeLimit,
      ],
      field.group && [field.group.role, field.group.label, field.group.required],
      ...(field.requiredMarker ? [field.requiredMarker] : []),
      ...(includeChoiceGroups && field.choiceGroup !== undefined ? [field.choiceGroup] : []),
    ]),
  ]);

/** Select only the requirement metadata that can be saved in the brief. */
export const inspectedFormRequirements = (assessment: FormAssessment): InspectedForm => ({
  status: 'inspected',
  url: assessment.page.url,
  fields: assessment.fields.map((field) => ({
    label: field.label,
    type: field.type,
    required: field.required,
    ...(field.requiredMarker ? { requiredMarker: field.requiredMarker } : {}),
    visible: field.visible,
    disabled: field.disabled,
    accept: field.accept,
    options: field.options,
    ...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
    ...(field.buttonType === undefined ? {} : { buttonType: field.buttonType }),
    ...(field.constraints === undefined ? {} : { constraints: field.constraints }),
    ...(field.optionsTotal === undefined ? {} : { optionsTotal: field.optionsTotal }),
    ...(field.optionsTruncated === undefined ? {} : { optionsTruncated: field.optionsTruncated }),
    ...(field.group === undefined ? {} : { group: field.group }),
    ...(field.choiceGroup === undefined ? {} : { choiceGroup: field.choiceGroup }),
    assessed: field.assessed,
    condition: field.condition,
    missingAnswer: field.missingAnswer,
  })),
  blockers: assessment.blockers,
  uninspected: assessment.uninspected,
});

/** Styled upload buttons may delegate to an invisible file input. */
export const hasApplicationControls = (
  controls: readonly Pick<FormControl, 'type' | 'visible' | 'disabled'>[],
) =>
  controls.some(
    ({ type, visible, disabled }) =>
      !disabled &&
      (visible || type === 'file') &&
      !['hidden', 'button', 'submit', 'reset', 'image'].includes(type),
  );

/** Legacy inspections without applicant controls remain readable. */
export const latestInspectedFormAssessment = (card: Pick<Card, 'formAssessments'>) => {
  const latest = card.formAssessments?.at(-1);
  return latest && hasApplicationControls(latest.fields) ? latest : undefined;
};

export const formChoiceIsCurrent = (
  card: Card,
  readRequirements: (assessment: FormAssessment) => InspectedForm = inspectedFormRequirements,
) => {
  const adopted = card.applicationContext?.form;
  const latest = latestInspectedFormAssessment(card);
  if (!adopted) return !card.url && !latest;
  if (adopted.status === 'manual') return !latest;
  if (!latest || !hasApplicationControls(adopted.fields)) return false;
  // A pre-v52 brief could not confirm group identity. Reinspection alone does not adopt it.
  const compareChoiceGroups = adopted.fields.some((field) => field.choiceGroup !== undefined);
  return (
    formRequirementKey(adopted) ===
    formRequirementKey(readRequirements(latest), compareChoiceGroups)
  );
};
