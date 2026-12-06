import type { ComputerApproval, Snapshot } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { historyTone } from '../helpers.ts';
import { requestStatus } from '../status.ts';
import type { ApprovalRequest } from '../types.ts';

const browser = (status: ComputerApproval['status']) =>
  ({
    kind: 'browser',
    key: `browser:${status}`,
    approval: { id: status, status, createdAt: '2026-10-30T09:00:00' } as ComputerApproval,
  }) satisfies ApprovalRequest;

describe('Inbox history', () => {
  it('names automatic browser records’ status without claiming the user approved them', () => {
    const data = { cards: [] } as unknown as Snapshot;
    const automatic = (status: ComputerApproval['status']): ApprovalRequest => {
      const request = browser(status);
      return { ...request, approval: { ...request.approval, automatic: true, mode: 'edits' } };
    };
    const shown = (request: ApprovalRequest) => [
      requestStatus(request, data),
      historyTone(request, data),
    ];
    expect(shown(automatic('approved'))).toEqual(['Allowed automatically', 'teal']);
    expect(shown(automatic('consumed'))).toEqual(['Ran automatically', 'teal']);
    expect(shown(automatic('rejected'))).toEqual(['Expired', 'quiet']);
    expect(shown(automatic('failed'))).toEqual(['Failed', 'ochre']);
    // The user's own decisions keep their words.
    expect(shown(browser('approved'))).toEqual(['Approved', 'teal']);
    expect(shown(browser('consumed'))).toEqual(['Executed', 'teal']);
    expect(shown(browser('rejected'))).toEqual(['Rejected', 'quiet']);
  });
});
