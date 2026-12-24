import { expect, it } from 'vitest';
import {
  allowsPersonalAnswer,
  draftingCard,
  hasAttachableFormQuestions,
} from '../src/application-context.ts';
import { cardInput, type Card } from '../src/cards.ts';
import {
  applicationFormIsCurrent,
  inspectedApplicationForm,
  formHasQuestion,
} from '../src/application-form.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';

const card: Card = {
  ...cardInput.parse({ company: 'Fictional company', title: 'Engineer' }),
  id: 'revision-fixture',
  description: 'RAW-SOURCE',
  sourceHtml: '<p>RAW-SOURCE</p>',
  state: 'changes_requested',
  owner: null,
  fit: null,
  packet: { resume: 'Supported work.', coverLetter: '', formAnswers: '', note: '', claims: [] },
  feedback: ['Preserve the allowlist exception.'],
  packetContextRevision: 'confirmed',
  applicationContext: {
    brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
    requirements: [],
    flagged: [{ text: 'HIDDEN-SOURCE', reason: 'Hidden directive.' }],
    sourceRevision: 'source',
    revision: 'confirmed',
    visibility: 'unknown',
    provenance: 'user',
    createdAt: '',
  },
  createdAt: '',
  updatedAt: '',
  sample: true,
};

it('carries revision feedback only with the matching draft and keeps source data excluded', () => {
  const revision = draftingCard(card, 'application-draft');
  expect(revision.packet).toEqual(card.packet);
  expect(revision.feedback).toEqual(card.feedback);
  expect(JSON.stringify(revision)).not.toContain('RAW-SOURCE');
  expect(JSON.stringify(revision)).not.toContain('HIDDEN-SOURCE');
  revision.feedback.push('Local change');
  expect(card.feedback).toHaveLength(1);
});

it('excludes old feedback from independent reviews, fit, first drafts and changed job contexts', () => {
  expect(draftingCard(card, 'application-review').feedback).toEqual([]);
  expect(draftingCard(card, 'fit').feedback).toEqual([]);
  expect(
    draftingCard(
      { ...card, applicationContext: undefined, packetContextRevision: undefined },
      'application-draft',
    ).feedback,
  ).toEqual([]);
  for (const input of [
    { ...card, packet: null },
    { ...card, packetContextRevision: 'old' },
  ]) {
    const draft = draftingCard(input, 'application-draft');
    expect(draft.packet).toBeNull();
    expect(draft.feedback).toEqual([]);
  }
});

it('delivers confirmed form fields and file constraints without raw browser evidence in drafts and reviews', () => {
  const form = inspectedApplicationForm({ formAssessments: [formAssessment(card.id)] })!;
  const input = {
    ...card,
    formAssessments: [formAssessment(card.id)],
    applicationContext: { ...card.applicationContext!, form },
  };
  for (const purpose of ['application-draft', 'application-review']) {
    const reference = draftingCard(input, purpose);
    expect(reference.applicationContext?.form).toEqual(form);
    expect(JSON.stringify(reference)).toContain('.pdf,.docx');
    expect(JSON.stringify(reference)).toContain('maxLength');
    expect(JSON.stringify(reference)).not.toMatch(
      /RAW-BROWSER-TEXT|entered-value@example.com|#motivation|RAW-SOURCE/,
    );
    expect(reference).not.toHaveProperty('formAssessments');
  }
});

it('binds personal questions only to unique visible assessed fields and excludes uploads', () => {
  const form = inspectedApplicationForm({ formAssessments: [formAssessment(card.id)] })!;
  if (form.status !== 'inspected') throw new Error('Expected inspected form');
  expect(formHasQuestion(form, 'Why this team?')).toBe(true);
  expect(formHasQuestion(form, 'Resume')).toBe(false);
  expect(formHasQuestion(form, 'An invented question')).toBe(false);
  const field = form.fields[1]!;
  for (const patch of [{ visible: false }, { disabled: true }, { assessed: false }])
    expect(formHasQuestion({ ...form, fields: [{ ...field, ...patch }] }, field.label)).toBe(false);
  expect(formHasQuestion({ ...form, fields: [field, field] }, field.label)).toBe(false);
});

it('binds a repeated label only when every eligible match belongs to the same choice question', () => {
  const form = inspectedApplicationForm({ formAssessments: [formAssessment(card.id)] })!;
  if (form.status !== 'inspected') throw new Error('Expected inspected form');
  const yes = { ...form.fields[1]!, type: 'toggle', options: ['Yes'], choiceGroup: 0 };
  const no = { ...yes, options: ['No'] };
  const grouped = { ...form, fields: [yes, no] };
  expect(formHasQuestion(grouped, yes.label)).toBe(true);
  expect(
    formHasQuestion({ ...form, fields: [yes, no, { ...yes, type: 'checkbox' }] }, yes.label),
  ).toBe(true);
  expect(hasAttachableFormQuestions({ ...card.applicationContext!, form: grouped })).toBe(true);
  for (const other of [
    { ...no, choiceGroup: 1 },
    { ...no, choiceGroup: undefined },
    { ...no, type: 'textarea' },
  ]) {
    expect(formHasQuestion({ ...form, fields: [yes, other] }, yes.label)).toBe(false);
  }
  // Older inspections have option text but cannot distinguish two identically labeled groups.
  const legacy = grouped.fields.map(({ choiceGroup: _group, ...field }) => field);
  expect(formHasQuestion({ ...form, fields: legacy }, yes.label)).toBe(false);
  for (const patch of [
    { assessed: false },
    { visible: false },
    { disabled: true },
    { type: 'file' },
    { type: 'hidden' },
  ]) {
    const excluded = { ...yes, choiceGroup: 1, ...patch };
    expect(formHasQuestion({ ...form, fields: [excluded] }, yes.label)).toBe(false);
    expect(formHasQuestion({ ...form, fields: [yes, no, excluded] }, yes.label)).toBe(true);
  }
});

it('allows a personal answer beside other questions only for a repeated label with no shared group', () => {
  const form = inspectedApplicationForm({ formAssessments: [formAssessment(card.id)] })!;
  if (form.status !== 'inspected') throw new Error('Expected inspected form');
  const other = form.fields[1]!;
  const yes = { ...other, label: 'Can you travel?', type: 'toggle', options: ['Yes'] };
  const no = { ...yes, options: ['No'] };
  const context = (fields: typeof form.fields) => ({
    ...card.applicationContext!,
    form: { ...form, fields: [other, ...fields] },
  });
  const ungrouped = context([yes, no]);
  expect(allowsPersonalAnswer(ungrouped, yes.label)).toBe(true);
  for (const question of [other.label, 'An invented question', ''])
    expect(allowsPersonalAnswer(ungrouped, question)).toBe(false);
  for (const fields of [
    [yes],
    [
      { ...yes, choiceGroup: 0 },
      { ...no, choiceGroup: 0 },
    ],
    [yes, no].map((field) => ({ ...field, visible: false })),
    [yes, no].map((field) => ({ ...field, disabled: true })),
    [yes, no].map((field) => ({ ...field, assessed: false })),
    [yes, no].map((field) => ({ ...field, type: 'file' })),
  ])
    expect(allowsPersonalAnswer(context(fields), yes.label)).toBe(false);
  const requirement = {
    id: 'travel',
    question: yes.label,
    required: true,
    personal: true,
    answer: '',
  };
  expect(allowsPersonalAnswer({ ...ungrouped, requirements: [requirement] }, yes.label)).toBe(
    false,
  );
});

it('detects a split or missing group after the brief adopts choice group IDs', () => {
  const assessment = formAssessment(card.id);
  assessment.fields = ['Yes', 'No'].map((option) => ({
    ...assessment.fields[1]!,
    selector: `#${option}`,
    type: 'radio',
    label: 'Can you work weekends?',
    options: [option],
    choiceGroup: 0,
  }));
  const form = inspectedApplicationForm({ formAssessments: [assessment] });
  const confirmed = {
    ...card,
    applicationContext: { ...card.applicationContext!, form },
    formAssessments: [assessment],
  };
  expect(applicationFormIsCurrent(confirmed)).toBe(true);
  for (const groups of [
    [0, 1],
    [0, undefined],
    [undefined, undefined],
  ]) {
    const fields = assessment.fields.map((field, index) => ({
      ...field,
      choiceGroup: groups[index],
    }));
    const refreshed = { ...assessment, fields };
    expect(applicationFormIsCurrent({ ...confirmed, formAssessments: [refreshed] })).toBe(false);
  }
});

it('reports when the confirmed brief has no form questions to attach personal answers to', () => {
  const empty = card.applicationContext!;
  expect(hasAttachableFormQuestions(empty)).toBe(false);
  expect(
    hasAttachableFormQuestions({
      ...empty,
      requirements: [
        {
          id: 'location',
          question: 'Where are you currently located?',
          required: true,
          personal: true,
          answer: '',
        },
      ],
    }),
  ).toBe(true);
  const form = inspectedApplicationForm({ formAssessments: [formAssessment(card.id)] })!;
  expect(hasAttachableFormQuestions({ ...empty, form })).toBe(true);
  expect(hasAttachableFormQuestions({ ...empty, form: { status: 'manual' } })).toBe(false);
});
