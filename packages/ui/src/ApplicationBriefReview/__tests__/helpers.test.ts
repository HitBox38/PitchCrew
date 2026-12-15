import { describe, expect, it } from 'vitest';
import {
  briefConfirmationBlocker,
  briefSummary,
  cardVersion,
  emptyBrief,
  formFindings,
  readVersion,
  type InspectedField,
} from '../helpers.ts';
import type { ContextResponse } from '../types.ts';
import type { Card } from '@pitchcrew/core';

const loaded: ContextResponse = {
  sourceRevision: 'source-1',
  context: null,
  flagged: [],
  form: null,
  formCurrent: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
  formAssessmentId: null,
};

describe('brief read version', () => {
  it('tells apart writes in the same millisecond that change the brief', () => {
    const at = '2026-01-01T00:00:00.000Z';
    const confirmed = { revision: 2, confirmedRevision: 2, confirmedAt: at };
    const read = { ...loaded, updatedAt: at, context: confirmed } as unknown as ContextResponse;
    const card = (applicationContext: unknown) =>
      ({ updatedAt: at, applicationContext }) as unknown as Card;
    expect(readVersion(read)).toBe(cardVersion(card(confirmed)));
    // A posting edit in the same millisecond clears the brief; a new confirmation revises it.
    expect(readVersion(read)).not.toBe(cardVersion(card(null)));
    expect(readVersion(read)).not.toBe(cardVersion(card({ ...confirmed, revision: 3 })));
    expect(readVersion({ ...read, formAssessmentId: 'form-2' })).not.toBe(
      cardVersion(card(confirmed)),
    );
  });
});

describe('stored source revision', () => {
  it('keeps the brief read across writes that leave the job source unchanged', () => {
    const at = '2026-01-01T00:00:00.000Z';
    const read = { ...loaded, updatedAt: at, storedRevision: 'source-1' };
    const card = (patch: object) =>
      ({ updatedAt: at, sourceRevision: 'source-1', ...patch }) as unknown as Card;
    // A packet save or state move changes updatedAt only.
    expect(readVersion(read)).toBe(cardVersion(card({ updatedAt: '2026-01-02T00:00:00.000Z' })));
    expect(readVersion(read)).not.toBe(cardVersion(card({ sourceRevision: 'source-2' })));
    // A card written before the revision was stored falls back to updatedAt on both sides.
    const legacy = { ...loaded, updatedAt: at, storedRevision: null };
    expect(readVersion(legacy)).toBe(cardVersion(card({ sourceRevision: undefined })));
    expect(readVersion(legacy)).not.toBe(
      cardVersion(card({ sourceRevision: undefined, updatedAt: '2026-01-02T00:00:00.000Z' })),
    );
  });
});

describe('brief confirmation blocker', () => {
  it('waits for the brief and active work before anything else', () => {
    const draft = emptyBrief();
    expect(briefConfirmationBlocker({ loaded: null, draft, busy: false, linked: true })).toContain(
      'Loading',
    );
    expect(briefConfirmationBlocker({ loaded, draft, busy: true, linked: true })).toContain(
      'active work',
    );
  });

  it('names the explicit form choice for linked jobs and never makes it for the user', () => {
    const draft = emptyBrief();
    expect(briefConfirmationBlocker({ loaded, draft, busy: false, linked: true })).toBe(
      'Inspect the application form, or choose to check it yourself, before confirming.',
    );
    expect(draft.form).toBeUndefined();
    expect(
      briefConfirmationBlocker({
        loaded,
        draft: { ...draft, form: { status: 'manual' } },
        busy: false,
        linked: true,
      }),
    ).toBe('');
  });

  it('leaves unlinked jobs and missing personal answers to the daemon', () => {
    const draft = {
      ...emptyBrief(),
      requirements: [{ id: 'why', question: 'Why?', required: true, personal: true, answer: '' }],
    };
    expect(briefConfirmationBlocker({ loaded, draft, busy: false, linked: false })).toBe('');
  });
});

const field = (patch: Partial<InspectedField>): InspectedField => ({
  label: 'Field',
  type: 'text',
  required: false,
  visible: true,
  disabled: false,
  accept: '',
  options: [],
  assessed: true,
  condition: '',
  missingAnswer: '',
  ...patch,
});

describe('inspected form summary', () => {
  it('shows only current reviewed answers and keeps the editable inspection unchanged', () => {
    const question = 'Can you travel?';
    const form = {
      status: 'inspected' as const,
      url: 'https://example.com/apply',
      blockers: [],
      uninspected: [],
      fields: ['Yes', 'No'].map((option) =>
        field({
          label: question,
          type: 'radio',
          choiceGroup: 0,
          options: [option],
          missingAnswer: 'Confirm travel',
        }),
      ),
    };
    const draft = { ...emptyBrief(), form };
    const card = {
      applicationContext: { revision: 'current' },
      packetContextRevision: 'current',
      packetReview: { contextRevision: 'current' },
      packet: { formAnswers: '**Can you travel?** Yes' },
    } as Card;
    const summary = briefSummary(draft, card, true);
    expect(summary.requirements).toMatchObject([{ question, answer: 'Yes' }]);
    expect(summary.form).toMatchObject({ fields: [{ missingAnswer: '' }, { missingAnswer: '' }] });
    expect(
      briefSummary(draft, { ...card, packetContextRevision: 'old' }, true).requirements[0]?.answer,
    ).toBe('');
    expect(briefSummary(draft, card, false).requirements[0]?.answer).toBe('');
    const saved = {
      id: 'travel',
      question,
      personal: true,
      required: true,
      answer: 'Occasionally',
    };
    const mismatch = briefSummary({ ...draft, requirements: [saved] }, card, true);
    expect(mismatch.requirements).toEqual([saved]);
    expect(mismatch.form).toMatchObject({
      fields: [{ missingAnswer: expect.stringContaining('saved answer') }, { missingAnswer: '' }],
    });
    expect(draft.requirements).toEqual([]);
    expect(form.fields[0]?.missingAnswer).toBe('Confirm travel');
  });

  it('pulls out what the user prepares and never counts uncertain controls as checked', () => {
    const found = formFindings({
      status: 'inspected',
      url: 'https://example.com/apply',
      fields: [
        field({ label: 'Resume', type: 'file', required: true, accept: '.pdf' }),
        field({ label: 'Why us?', type: 'textarea', maxLength: 500, missingAnswer: 'Motivation' }),
        field({ label: '', visible: false }),
        field({ label: 'Notes', assessed: false }),
        field({ label: 'Summary', type: 'textarea', maxLength: 300 }),
      ],
      blockers: [],
      uninspected: [],
    });
    expect(found.required).toBe(1);
    expect(found.files.map((item) => item.name)).toEqual(['Resume']);
    expect(found.missing.map((item) => item.name)).toEqual(['Why us?']);
    // A field the user owes an answer to carries its limit there, so it isn't listed twice.
    expect(found.limits.map((item) => item.name)).toEqual(['Summary']);
    expect(found.uncertain).toBe(2);
  });
});
