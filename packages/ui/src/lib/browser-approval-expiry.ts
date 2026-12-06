import type { Run } from '@pitchcrew/core';
import { runtimeTimeLimit } from '@pitchcrew/core/run-limits';
import { clockLabel } from './time.ts';

export const browserApprovalExpiry = (run: Run | undefined) => {
  const ends = run?.status === 'running' ? Date.parse(run.startedAt) + runtimeTimeLimit : NaN;
  return Number.isNaN(ends) ? null : new Date(ends).toISOString();
};

export const browserApprovalExpiryNotice = (expiresAt: string | null) =>
  expiresAt
    ? `Approval expires with the run around ${clockLabel(expiresAt)}.`
    : 'Approval expires when the run ends.';
