import { describe, expect, it } from 'vitest';
import type { ComputerApproval, FormAssessment } from '@pitchcrew/core';
import { automaticSteps, formFillProgress } from '../clay-states.ts';

describe('automatic steps', () => {
  const step = (id: string, patch: Partial<ComputerApproval>) =>
    ({
      id,
      runId: 'run',
      roleId: 'writer',
      automatic: true,
      status: 'consumed',
      createdAt: `2026-10-31T10:0${id}:00.000Z`,
      action: { kind: 'fill', selector: '#name', value: 'x' },
      ...patch,
    }) as ComputerApproval;
  it('keeps only settled automatic records from this run, newest first', () => {
    const steps = automaticSteps(
      [
        step('1', {}),
        step('2', { automatic: false }),
        step('3', { runId: 'other' }),
        step('4', { status: 'pending' }),
        step('5', {}),
        step('6', { roleId: 'scout' }),
        step('7', { status: 'failed' }),
        // Expired unused (rejected) or not run yet (approved): never shown as a done step.
        step('8', { status: 'rejected' }),
        step('9', { status: 'approved' }),
      ],
      'writer',
      'run',
    );
    expect(steps.map((item) => item.id)).toEqual(['7', '5']);
  });
});

describe('form filling progress', () => {
  const page = 'https://boards.example.com/acme/jobs/1/apply';
  const field = (selector: string, patch: Record<string, unknown> = {}) => ({
    selector,
    label: selector.slice(1),
    type: 'text',
    required: true,
    visible: true,
    disabled: false,
    accept: '',
    options: [],
    condition: '',
    missingAnswer: '',
    assessed: true,
    ...patch,
  });
  const assessment = {
    page: { url: `${page}?step=1` },
    fields: [
      field('#first'),
      field('#email'),
      field('#resume', { type: 'file' }),
      field('#submit', { type: 'submit' }),
      field('#hidden', { visible: false }),
      field('#skipped', { assessed: false }),
    ],
  } as unknown as FormAssessment;
  const done = (
    id: string,
    action: Record<string, unknown>,
    patch: Partial<ComputerApproval> = {},
  ) =>
    ({
      id,
      runId: 'run',
      roleId: 'submitter',
      status: 'consumed',
      createdAt: '2026-10-31T10:00:00.000Z',
      page: { url: page },
      action,
      ...patch,
    }) as unknown as ComputerApproval;
  const progress = (approvals: ComputerApproval[], url = page) =>
    formFillProgress(approvals, assessment, 'submitter', 'run', url);
  it('counts distinct assessed fields this run filled on the same page', () => {
    expect(
      progress([
        done('1', { kind: 'fill', selector: '#first', value: 'Sam' }),
        done('2', { kind: 'fill', selector: '#first', value: 'Sam' }, { automatic: true }),
        done('3', { kind: 'click', selector: '#submit' }),
        done('4', { kind: 'fill', selector: '#email', value: 'x' }, { status: 'failed' }),
        done('5', { kind: 'fill', selector: '#email', value: 'x' }, { runId: 'other' }),
      ]),
    ).toEqual({ filled: 1, total: 3 });
  });
});
