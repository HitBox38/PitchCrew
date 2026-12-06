import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import {
  Board,
  assertConfirmedContext,
  assertReviewedContext,
  digestPacket,
  jobSourceRevision,
  saveApplicationContext,
} from '../src/index.ts';
import {
  applicationFormSchema,
  cardInput,
  currentEventVersion,
  decodeEvent,
  inspectedApplicationForm,
  type Card,
} from '@pitchcrew/core';
import { inspectedFormRequirements } from '@pitchcrew/core/form-requirements';
import { formAssessment } from './fixtures/form.ts';
import { reviewFixturePacket } from './fixtures/application-context.ts';
import { packet } from './fixtures/packet.ts';

const boards: Board[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
});
const fixture = () => {
  const board = new Board(':memory:');
  boards.push(board);
  const card = board.createCard(
    cardInput.parse({ company: 'Fixture', title: 'Engineer', url: 'https://example.com/apply' }),
  );
  const context = {
    brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
    requirements: [],
    flagged: [],
  };
  const save = (data: unknown) => {
    const current = board.get<Card>('card', card.id);
    return saveApplicationContext(
      board,
      card.id,
      jobSourceRevision(current),
      current.applicationContext?.revision ?? null,
      data,
      true,
    );
  };
  return { board, card, context, save };
};

it('requires inspection or an explicit manual choice for linked application drafting', () => {
  const { board, card, context, save } = fixture();
  expect(() => save(context)).toThrow('Inspect the application form');
  const uninspected = saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    context,
    false,
  );
  expect(() => assertConfirmedContext(uninspected)).toThrow('Inspect the application form');
  const manual = save({ ...context, form: { status: 'manual' } });
  expect(assertConfirmedContext(manual).form).toEqual({ status: 'manual' });
});

it.each(['empty', 'hidden-input-only'])('blocks legacy %s forms', (kind) => {
  const { board, card, context, save } = fixture();
  const sample = formAssessment(card.id);
  const fields =
    kind === 'empty'
      ? []
      : [{ ...sample.fields[0]!, type: 'hidden', visible: false, required: false }];
  const inspection = { ...sample, fields };
  const historical = board.updateCard(
    card.id,
    { formAssessments: [inspection] },
    'submitter',
    'Historical inspection without applicant controls',
  );
  const form = inspectedFormRequirements(inspection);
  if (kind === 'empty')
    form.uninspected = [...form.uninspected, 'No application controls were inspected.'];
  expect(inspectedApplicationForm(historical)).toBeUndefined();
  expect(() => save({ ...context, form })).toThrow('The inspected form changed');

  // Reproduce a brief and packet review saved before this inspection was rejected.
  const sourceRevision = jobSourceRevision(card);
  const revision = createHash('sha256')
    .update(JSON.stringify([sourceRevision, context.brief, [], [], form]))
    .digest('hex');
  const packetDigest = digestPacket(card.id, packet);
  board.record(
    'card',
    {
      ...historical,
      state: 'awaiting_approval',
      applicationContext: {
        ...context,
        form,
        sourceRevision,
        revision,
        confirmedRevision: revision,
        confirmedAt: inspection.createdAt,
        createdAt: inspection.createdAt,
        visibility: 'unknown',
        provenance: 'user',
      },
      packet,
      packetContextRevision: revision,
      packetReview: {
        contextRevision: revision,
        packetDigest,
        runId: 'historical-review',
        reviewedAt: inspection.createdAt,
      },
    },
    'user',
    'Historical confirmation without applicant controls',
  );
  board.record(
    'approval',
    {
      id: 'historical-approval',
      cardId: card.id,
      action: 'export_packet',
      contextRevision: revision,
      digest: packetDigest,
      packet,
      status: 'approved',
      createdAt: inspection.createdAt,
      decidedAt: inspection.createdAt,
    },
    'user',
    'Historical approval without applicant controls',
  );
  board.rebuild();
  expect(board.get<Card>('card', card.id).applicationContext?.form).toEqual(form);
  expect(() => board.requestApproval(card.id)).toThrow('Inspect the application form');
  expect(() => board.consumeApproval('historical-approval', card.id, packetDigest)).toThrow(
    'Inspect the application form',
  );

  const manual = save({ ...context, form: { status: 'manual' } });
  expect(assertConfirmedContext(manual).form).toEqual({ status: 'manual' });
  expect(manual.state).toBe('changes_requested');
  expect(manual.packetReview).toBeUndefined();
});

it('binds reviewed requirements to actual inspected fields and rejects forged or changed metadata', () => {
  const { board, card, context, save } = fixture();
  const assessed = board.updateCard(
    card.id,
    { formAssessments: [formAssessment(card.id)] },
    'submitter',
    'Inspected fixture',
  );
  const form = inspectedApplicationForm(assessed)!;
  expect(form.status).toBe('inspected');
  if (form.status !== 'inspected') throw new Error('Expected inspected form');
  expect(() => save({ ...context, form: { ...form, fields: [] } })).toThrow(
    'inspected form changed',
  );
  save({ ...context, form });
  board.record(
    'card',
    { ...board.get<Card>('card', card.id), state: 'agreed', packet },
    'writer',
    'Fixture packet',
  );
  const reviewed = reviewFixturePacket(board, card.id);
  expect(assertReviewedContext(reviewed).form).toEqual(form);
  const approval = board.requestApproval(card.id);
  board.decideApproval(approval.id, true);
  const changed = formAssessment(card.id);
  changed.fields[0]!.accept = '.docx';
  const current = board.updateCard(
    card.id,
    { formAssessments: [changed] },
    'submitter',
    'Changed requirements',
  );
  expect(() => assertConfirmedContext(current)).toThrow('Review the latest form inspection');
  expect(() => assertReviewedContext(current)).toThrow('Review the latest form inspection');
  const adopted = save({ ...context, form: inspectedApplicationForm(current) });
  expect(adopted.packetReview).toBeUndefined();
  expect(board.get<{ status: string }>('approval', approval.id).status).toBe('rejected');
  board.rebuild();
  expect(board.get<Card>('card', card.id).applicationContext?.form).toEqual(
    adopted.applicationContext?.form,
  );
});

it('keeps the confirmed brief current when a new inspection only revises annotations', () => {
  const { board, card, context, save } = fixture();
  const inspection = formAssessment(card.id);
  inspection.fields[1]!.condition = 'Shown on the first page';
  inspection.blockers = ['Sign-in needed for the next page'];
  const assessed = board.updateCard(
    card.id,
    { formAssessments: [inspection] },
    'submitter',
    'First inspection',
  );
  const form = inspectedApplicationForm(assessed);
  const confirmed = save({ ...context, form });
  const reinspection = {
    ...inspection,
    id: 'second-inspection',
    fields: [
      { ...inspection.fields[0]!, assessed: false },
      { ...inspection.fields[1]!, condition: 'Visible on page one', missingAnswer: '' },
    ],
    blockers: ['Page two requires sign-in'],
    uninspected: ['Questions on the following page'],
  };
  const current = board.updateCard(
    card.id,
    { formAssessments: [inspection, reinspection] },
    'submitter',
    'Second inspection',
  );
  expect(assertConfirmedContext(current)).toEqual(confirmed.applicationContext);
});

it('saves a personal answer with reordered stored form keys while preserving reviewed annotations', () => {
  const { board, card, context, save } = fixture();
  const assessed = board.updateCard(
    card.id,
    { formAssessments: [formAssessment(card.id)] },
    'submitter',
    'Inspected fixture',
  );
  const form = inspectedApplicationForm(assessed);
  if (form?.status !== 'inspected') throw new Error('Expected inspected form');
  const requirement = { id: 'why', question: 'Why this team?', required: true, personal: true };
  const confirmed = save({ ...context, form, requirements: [{ ...requirement, answer: '' }] });
  const { uninspected, ...rest } = form;
  const stored = { uninspected, ...rest };
  board.updateCard(
    card.id,
    { applicationContext: { ...confirmed.applicationContext!, form: stored } },
    'user',
    'Saved form with different JSON key order',
  );
  const answer = (submitted: typeof form) =>
    saveApplicationContext(
      board,
      card.id,
      jobSourceRevision(card),
      confirmed.applicationContext!.revision,
      { ...context, form: submitted, requirements: [{ ...requirement, answer: 'The team.' }] },
      'personal-answer',
    );
  expect(() =>
    answer({ ...stored, fields: stored.fields.map((field) => ({ ...field, missingAnswer: '' })) }),
  ).toThrow('inspected form changed');
  const updated = assertConfirmedContext(answer(stored));
  expect(updated.form).toEqual(form);
  expect(updated.requirements[0]?.answer).toBe('The team.');
});

it('retains constraint/group/choice evidence through confirmation and replay, making changed constraints stale', () => {
  const { board, card, context, save } = fixture();
  const assessment = formAssessment(card.id);
  assessment.fields[1] = {
    ...assessment.fields[1]!,
    constraints: {
      minLength: { status: 'declared', value: '20' },
      maxLength: { status: 'declared', value: '500' },
      min: { status: 'absent' },
      max: { status: 'unavailable' },
      step: { status: 'absent' },
      uploadSizeLimit: 'unknown',
    },
    optionsTotal: 105,
    optionsTruncated: true,
    group: { role: 'radiogroup', label: 'Fictional question', required: true },
  };
  const assessed = board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Fixture evidence',
  );
  const form = inspectedApplicationForm(assessed)!;
  const confirmed = save({ ...context, form });
  expect(assertConfirmedContext(confirmed).form).toEqual(form);
  const rawEvents = board.events().map((event) => JSON.stringify(event));
  expect(board.events()[0]!.version).toBe(currentEventVersion);
  board.rebuild();
  expect(board.get<Card>('card', card.id).applicationContext?.form).toEqual(form);
  expect(board.events().map((event) => JSON.stringify(event))).toEqual(rawEvents);
  if (form.status !== 'inspected') throw new Error('Expected inspected form');
  expect(
    applicationFormSchema.safeParse({
      ...form,
      fields: [
        {
          ...form.fields[1],
          constraints: {
            ...form.fields[1]!.constraints,
            minLength: { status: 'declared', value: 'x'.repeat(201) },
          },
        },
      ],
    }).success,
  ).toBe(false);
  assessment.fields[1]!.constraints!.minLength = { status: 'declared', value: '21' };
  const changed = board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Changed length',
  );
  expect(() => assertConfirmedContext(changed)).toThrow('Review the latest form inspection');
});

it('keeps historical absent evidence unavailable without rewriting version 37 records', () => {
  const { board, card } = fixture();
  const assessment = formAssessment(card.id);
  const event = {
    id: 1,
    version: 37,
    kind: 'form_assessment',
    entityId: assessment.id,
    actor: 'submitter',
    message: 'Historical fixture',
    data: assessment,
    createdAt: assessment.createdAt,
  };
  const raw = JSON.stringify(event);
  expect(decodeEvent(raw).data).toEqual(assessment);
  board.db.prepare('INSERT INTO events(json) VALUES (?)').run(raw);
  board.rebuild();
  const form = inspectedApplicationForm({ formAssessments: [assessment] });
  expect(form?.status).toBe('inspected');
  if (form?.status !== 'inspected') throw new Error('Expected historical form');
  expect(form.fields[0]!.constraints).toBeUndefined();
  expect(form.fields[0]!.optionsTruncated).toBeUndefined();
  expect(form.fields[0]!.group).toBeUndefined();
  expect(
    (board.db.prepare('SELECT json FROM events ORDER BY id DESC LIMIT 1').get() as { json: string })
      .json,
  ).toBe(raw);
});
