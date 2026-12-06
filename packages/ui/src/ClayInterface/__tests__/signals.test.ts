import { describe, expect, it } from 'vitest';
import type { Approval, Card, Snapshot } from '@pitchcrew/core';
import { formAssessment } from '../../../../board/test/fixtures/form.ts';
import { decisions, jobSignals } from '../signals.ts';

const card = (id: string, fields: Partial<Card> = {}) =>
  ({
    id,
    company: id,
    title: 'Engineer',
    state: 'lead',
    updatedAt: '2026-10-30T09:00:00.000Z',
    ...fields,
  }) as Card;

const snapshot = (fields: Partial<Snapshot>) =>
  ({ cards: [], roles: [], runs: [], approvals: [], computerApprovals: [], ...fields }) as Snapshot;

describe('clay decisions', () => {
  it('asks to confirm only unconfirmed briefs past the lead stage', () => {
    const context = { revision: 'b', createdAt: '2026-10-30T08:00:00.000Z' };
    const inspectedAfterConfirmation = {
      applicationContext: {
        ...context,
        confirmedAt: 'x',
        confirmedRevision: 'b',
        form: { status: 'manual' },
      } as Card['applicationContext'],
      formAssessments: [formAssessment('changed')],
    };
    const data = snapshot({
      cards: [
        card('open', {
          state: 'shortlisted',
          applicationContext: context as Card['applicationContext'],
        }),
        card('changed', { state: 'shortlisted', ...inspectedAfterConfirmation }),
        card('submitted', { state: 'submitted', ...inspectedAfterConfirmation }),
        card('unconfirmed', {
          state: 'submitted',
          applicationContext: context as Card['applicationContext'],
        }),
        // A lead's brief is confirmed before drafting, so it does not wait on the user yet.
        card('lead', { fit: 60, applicationContext: context as Card['applicationContext'] }),
        card('done', {
          applicationContext: {
            ...context,
            confirmedAt: 'x',
            confirmedRevision: 'b',
          } as Card['applicationContext'],
        }),
        card('closed', {
          state: 'withdrawn',
          applicationContext: context as Card['applicationContext'],
        }),
      ],
    });
    expect(decisions(data).map((item) => item.cardId)).toEqual(['open', 'changed', 'unconfirmed']);
  });

  it('keeps an unchanged job’s signal across snapshots, so its card can skip rendering', () => {
    const question = {
      id: 'q',
      cardId: 'asking',
      roleId: 'scout',
      threadId: 't',
      status: 'pending',
      question: 'Overlap?',
      createdAt: '2026-10-30T10:00:00.000Z',
    };
    const run = { id: 'r', roleId: 'writer', cardId: 'working', status: 'running' };
    const data = snapshot({
      cards: [card('asking'), card('working')],
      runs: [run] as Snapshot['runs'],
      userInputs: [question] as Snapshot['userInputs'],
    });
    const first = jobSignals(data);
    expect(jobSignals(data)).toBe(first);
    // A later snapshot rebuilt from the same data, as a stream frame or refresh delivers it.
    const same = jobSignals(structuredClone(data));
    expect(same.get('asking')).toBe(first.get('asking'));
    expect(same.get('working')).toBe(first.get('working'));
    const answered = jobSignals(
      snapshot({
        ...structuredClone(data),
        userInputs: [{ ...question, status: 'answered' }] as Snapshot['userInputs'],
      }),
    );
    expect(answered.has('asking')).toBe(false);
    expect(answered.get('working')).toBe(first.get('working'));
    const progressed = jobSignals(
      snapshot({
        ...structuredClone(data),
        runs: [{ ...run, message: 'Drafting' }] as Snapshot['runs'],
      }),
    );
    expect(progressed.get('working')).not.toBe(first.get('working'));
    expect(progressed.get('working')?.run).toMatchObject({ message: 'Drafting' });
  });

  it('shows the changed brief ahead of an old export and preserves submission verification', () => {
    const job = card('job', {
      state: 'awaiting_approval',
      applicationContext: {
        revision: 'old-form',
        confirmedRevision: 'old-form',
        confirmedAt: '2026-10-30T09:00:00.000Z',
        form: { status: 'manual' },
      } as Card['applicationContext'],
      formAssessments: [formAssessment('job')],
      packet: { resume: 'Same packet' } as Card['packet'],
    });
    const approval = {
      id: 'old-export',
      cardId: job.id,
      contextRevision: 'old-form',
      status: 'consumed',
      packet: job.packet,
      createdAt: '2026-10-30T08:00:00.000Z',
    } as Approval;
    const data = snapshot({ cards: [job], approvals: [approval] });
    expect(decisions(data).map(({ kind }) => kind)).toEqual(['brief']);

    job.submissionAttempts = [
      { exportApprovalId: approval.id, status: 'uncertain' },
    ] as Card['submissionAttempts'];
    expect(decisions(data)).toContainEqual(expect.objectContaining({ stage: 'verify' }));
  });
});
