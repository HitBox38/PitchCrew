import { expect, it } from 'vitest';
import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { decisionDestination } from '../tools/decisions/destination.ts';

const data = {
  cards: [{ id: 'job', state: 'submitted' }],
  approvals: [{ id: 'packet', cardId: 'job', status: 'consumed' }],
  computerApprovals: [],
  userInputs: [{ id: 'answered', threadId: 'chat' }],
  conversations: [{ id: 'chat' }],
} as unknown as Snapshot;

it('takes old links to the matching brief or the actual retired decision, never another request', () => {
  const items = [{ kind: 'brief', entityId: 'job', key: 'brief:job' }] as AttentionItem[];
  expect(decisionDestination('brief-job', data, items)).toEqual({
    to: '/',
    search: { item: 'brief:job' },
  });
  expect(decisionDestination('brief-job', data, [])).toEqual({ to: '/', search: { job: 'job' } });
  expect(decisionDestination('packet', data, items)).toEqual({
    to: '/inbox',
    search: { view: 'history', entry: 'packet:packet' },
  });
  expect(decisionDestination('answered', data, items)).toEqual({
    to: '/chat/$thread',
    params: { thread: 'chat' },
  });
  expect(decisionDestination('gone', data, items)).toEqual({
    to: '/inbox',
    search: { view: 'history' },
  });
});

it('preserves the specific submission to verify even after a manual stage change', () => {
  const cards = [
    {
      ...data.cards[0],
      submissionAttempts: [
        { id: 'first', exportApprovalId: 'other', status: 'uncertain' },
        { id: 'second', exportApprovalId: 'packet', status: 'uncertain' },
      ],
    },
  ] as Snapshot['cards'];
  expect(decisionDestination('packet', { ...data, cards }, [])).toEqual({
    to: '/',
    search: { item: 'verify:second' },
  });
});

it('never falls back to a deleted job when the original conversation is unavailable', () => {
  const removed = {
    ...data,
    cards: [{ id: 'job', deletedAt: '2026-01-01', state: 'awaiting_approval' }],
    approvals: [{ id: 'export', cardId: 'job', status: 'pending' }],
    computerApprovals: [{ id: 'browser', cardId: 'job', status: 'approved' }],
    runs: [],
  } as unknown as Snapshot;
  for (const id of ['brief-job', 'browser', 'export']) {
    expect(decisionDestination(id, removed, [])).toEqual({
      to: '/inbox',
      search: { view: 'history' },
    });
  }
});
