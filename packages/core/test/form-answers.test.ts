import { expect, it } from 'vitest';
import { formAnswerView, parseFormAnswers, reviewedRadio } from '../src/form-answers.ts';

const question = 'Are you legally authorized to work here?';
const answer = 'Authorized to work (No sponsorship required)';
const other = 'Authorized to work (Sponsorship required)';
const fields = [answer, other].map((option) => ({
  label: question,
  type: 'radio',
  choiceGroup: 0,
  options: [option],
  required: true,
  visible: true,
  disabled: false,
  assessed: true,
  accept: '',
  condition: '',
  missingAnswer: 'Confirm work authorization',
}));
const answers = [{ question, answer }];

it.each([
  ['**Eligible?** Yes', 'Eligible?', 'Yes'],
  ['- __Eligible?__ **Yes**', 'Eligible?', 'Yes'],
  ['1. *Eligible?* — _No_', 'Eligible?', 'No'],
  ['_Start date_: May 1', 'Start date', 'May 1'],
  ['***Office:*** New York', 'Office', 'New York'],
  ['**Region** North_East', 'Region', 'North_East'],
  ['**Roles?** **Frontend** or **Full-stack**', 'Roles?', 'Frontend or Full-stack'],
  ['**Roles?** *Frontend* / *Backend*', 'Roles?', 'Frontend / Backend'],
  ['**Roles?** __Frontend__ and _Backend_', 'Roles?', 'Frontend and Backend'],
  ['**Roles?** **Frontend** only', 'Roles?', 'Frontend only'],
  ['**Region** **North_East** or South_West', 'Region', 'North_East or South_West'],
  ['**Region** __North_East__ or _South_West_', 'Region', 'North_East or South_West'],
  ['**Region** North_East_West', 'Region', 'North_East_West'],
  ['**Formula** 2 * 3 * 4', 'Formula', '2 * 3 * 4'],
  ['**Roles?** **Frontend*', 'Roles?', '**Frontend*'],
  ['Eligible? No', 'Eligible?', 'No'],
  ['Start time: 09:30', 'Start time', '09:30'],
])('separates the whole question and answer in %s', (line, question, answer) => {
  expect(parseFormAnswers(line)).toEqual([{ question, answer }]);
});

it('ignores non-answers, front matter, and hidden comments', () => {
  expect(
    parseFormAnswers('---\nEligible: Yes\n---\n**Eligible?**\n<!-- Eligible? Yes -->\nNo'),
  ).toEqual([]);
});

it('accepts only a unique whole label with typographic differences', () => {
  const reviewed = [
    {
      question: question.toUpperCase(),
      answer: 'Authorized  to work (ＮＯ\u00a0sponsorship required).',
    },
  ];
  expect(reviewedRadio(fields, question, reviewed)).toBe(fields[0]);
  expect(reviewedRadio(fields, question, [{ question, answer: '**' + answer + '**' }])).toBe(
    fields[0],
  );
  expect(reviewedRadio(fields, question, [...answers, ...reviewed])).toBe(fields[0]);
});

it.each([
  'Authorized to work',
  'Authorized to work in Israel without visa sponsorship',
  'Not authorized to work (No sponsorship required)',
  'Authorized to work (No sponsorship required)?',
  'No sponsorship required',
  'on',
  '',
])('does not infer an option from "%s"', (answer) => {
  expect(reviewedRadio(fields, question, [{ question, answer }])).toBeUndefined();
});

it('keeps the entire multi-span answer and never picks one of its parts', () => {
  const parsed = parseFormAnswers('**' + question + '** **Frontend** or **Full-stack**');
  const roles = ['Frontend', 'Full-stack'].map((option) => ({ ...fields[0]!, options: [option] }));
  expect(reviewedRadio(roles, question, parsed)).toBeUndefined();
  const both = { ...fields[0]!, options: ['Frontend or Full-stack'] };
  expect(reviewedRadio([...roles, both], question, parsed)).toBe(both);
});

it('rejects a group if any label reaches the browser truncation limit', () => {
  const long = 'A'.repeat(500);
  const group = [fields[0]!, { ...fields[1]!, options: [long] }];
  expect(reviewedRadio(group, question, answers)).toBeUndefined();
  expect(reviewedRadio(group, question, [{ question, answer: long }])).toBeUndefined();
});

it('stops on conflicting answers, other questions, duplicate options and ambiguous groups', () => {
  expect(reviewedRadio(fields, question, answers, other)).toBeUndefined();
  expect(
    reviewedRadio(fields, question, [...answers, { question, answer: other }]),
  ).toBeUndefined();
  expect(
    reviewedRadio(fields, question, [{ question: 'Can you travel?', answer }]),
  ).toBeUndefined();
  const first = fields[0]!;
  for (const ambiguous of [
    [...fields, { ...first, options: [answer.toUpperCase()] }],
    [...fields, { ...first, choiceGroup: 1 }],
    [...fields, { ...first, label: 'Other question?' }],
    [...fields, { ...first, options: [] }],
    [{ ...first, disabled: true }, fields[1]!],
    [{ ...first, visible: false }, fields[1]!],
    fields.map((field) => ({ ...field, choiceGroup: undefined })),
  ])
    expect(reviewedRadio(ambiguous, question, answers)).toBeUndefined();
});

const brief = {
  brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
  requirements: [],
  flagged: [],
  form: {
    status: 'inspected' as const,
    url: 'https://example.com',
    fields,
    blockers: [],
    uninspected: [],
  },
};
const requirement = { id: 'auth', question, personal: true, required: true, answer };
it('shows a single personal answer and clears every stale note without editing evidence', () => {
  const view = formAnswerView(brief, answers);
  expect(view.requirements).toEqual([{ ...requirement, id: expect.any(String) }]);
  expect(view.form.fields.map((field) => field.missingAnswer)).toEqual(['', '']);
  expect(brief.requirements).toEqual([]);
  expect(brief.form.fields.every((field) => field.missingAnswer)).toBe(true);
  const confirmed = formAnswerView({ ...brief, requirements: [requirement] }, []);
  expect(confirmed.requirements).toEqual([requirement]);
  expect(confirmed.form.fields.every((field) => !field.missingAnswer)).toBe(true);
});

it('keeps a saved answer visible when it cannot identify a single radio option', () => {
  const entry = { ...requirement, answer: 'Yes' };
  const view = formAnswerView({ ...brief, requirements: [entry] }, []);
  expect(view.requirements).toEqual([entry]);
  expect(view.form.fields.filter((field) => field.missingAnswer)).toHaveLength(1);
  expect(view.form.fields[0]?.missingAnswer).toContain('saved answer');
  expect(reviewedRadio(fields, question, view.requirements)).toBeUndefined();
});

it('flags an empty or conflicting answer once without clearing the saved answer', () => {
  const form = { ...brief.form, fields: fields.map((field) => ({ ...field, missingAnswer: '' })) };
  for (const entry of [requirement, { ...requirement, answer: '' }]) {
    const view = formAnswerView(
      { ...brief, form, requirements: [entry] },
      entry.answer ? [{ question, answer: other }] : [],
    );
    expect(view.requirements).toEqual([entry]);
    expect(view.form.fields.filter((field) => field.missingAnswer)).toHaveLength(1);
  }
});
