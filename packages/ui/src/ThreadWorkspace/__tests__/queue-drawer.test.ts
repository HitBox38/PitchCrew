import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ThreadQueue } from '../ThreadQueue.tsx';

vi.mock('../context.ts', () => ({
  useThreadFrame: () => ({
    app: {
      attention: [],
      data: { cards: [], queue: { concurrency: 3, active: 1, background: 1, queues: [] } },
    },
  }),
}));
vi.mock('@/QueuePage/classify.ts', () => ({
  classifyQueues: () => ({ working: [], needsYou: [], paused: [], upNext: [], activeAgents: 0 }),
}));
vi.mock('../ThreadIcon.tsx', () => ({ ThreadIcon: () => null }));
vi.mock('@/QueuePage/components/QueueCapacity.tsx', () => ({ QueueCapacity: () => null }));
vi.mock('@/QueuePage/components/AddQueueAction.tsx', () => ({ AddQueueAction: () => null }));

it('explains occupied slots on a standalone draft even when only background routines are running', () => {
  const html = renderToStaticMarkup(createElement(ThreadQueue));
  expect(html).toContain('1 background routine running');
  expect(html).not.toContain('No work queued.');
});
