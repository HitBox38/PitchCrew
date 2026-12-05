import { expect, it } from 'vitest';
import type { WorkspaceQueue, WorkQueueView } from '@pitchcrew/core';
import { queueAttention } from '../helpers.ts';

const view = (state: WorkQueueView['state'], pauseKind?: WorkQueueView['pauseKind']) =>
  ({ state, paused: state === 'paused', pauseKind }) as WorkQueueView;
const workspace = (queues: WorkQueueView[], active = 2, concurrency = 5): WorkspaceQueue => ({
  active,
  concurrency,
  background: 0,
  queues,
});

it('reports failed work separately from queues on hold', () => {
  expect(
    queueAttention(
      workspace([
        view('running'),
        view('ready'),
        view('waiting'),
        view('paused', 'user'),
        view('paused', 'interrupted'),
        view('paused', 'failed'),
        view('blocked'),
      ]),
    ),
  ).toEqual({ onHold: 4, failed: 1 });
});
