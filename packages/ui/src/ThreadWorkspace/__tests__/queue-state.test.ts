import { expect, it, vi } from 'vitest';
import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { threadQueues } from '../queue-state.ts';

vi.mock('@/QueuePage/classify.ts', () => ({
  classifyQueues: (data: Snapshot) => ({
    working: data.queue!.queues.map((queue) => ({ queue, runs: queue.runs })),
    needsYou: [],
    paused: [],
    upNext: [],
    activeAgents: 3,
  }),
}));

const data = {
  queue: {
    active: 2,
    queues: [
      { id: 'job:1', runs: [{ id: 'holding' }, { id: 'writing' }] },
      { id: 'job:2', runs: [{ id: 'continuing' }] },
    ],
  },
  computerApprovals: [
    { id: 'request', runId: 'holding' },
    { id: 'auto', runId: 'continuing' },
  ],
} as unknown as Snapshot;

it('separates approval holds without hiding a working teammate or freeing a slot', () => {
  const item = {
    entityId: 'request',
    kind: 'browser',
    queueId: 'job:1',
    holdsSlot: true,
  } as AttentionItem;
  const { working, approvals, activeAgents } = threadQueues(data, [item]);
  expect(working.map((entry) => entry.queue.id)).toEqual(['job:2']);
  expect(approvals[0].approvals).toEqual([item]);
  expect(approvals[0].runs.map((run) => run.id)).toEqual(['writing']);
  expect(activeAgents).toBe(2);
  expect(data.queue!.active).toBe(2);
  expect(data.queue!.queues[0].runs).toHaveLength(2);
  const resumed = threadQueues(data, []);
  expect(resumed.approvals).toHaveLength(0);
  expect(resumed.working).toHaveLength(2);
  expect(resumed.activeAgents).toBe(3);
});
