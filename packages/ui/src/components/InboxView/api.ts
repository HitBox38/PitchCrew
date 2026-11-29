import type { Approval, ComputerApproval } from '@pitchcrew/core';
import { api } from '@/api.ts';

export const loadPacketApproval = (id: string, signal: AbortSignal) =>
  api<{ approval: Approval; artifactPages: Record<string, number> }>(
    `/approvals/${encodeURIComponent(id)}`,
    'GET',
    undefined,
    signal,
  );

export const loadBrowserApproval = (id: string, signal: AbortSignal) =>
  api<{ approval: ComputerApproval }>(
    `/computer-approvals/${encodeURIComponent(id)}`,
    'GET',
    undefined,
    signal,
  );
