import { expect, it } from 'vitest';
import { recordChatActivity } from '../chat-activity.ts';
import type { CrewContext } from '../types.ts';

it('rejects non-runtime activity steps using the reserved native- prefix', () => {
  const context = {
    closing: true,
    board: { get: () => ({ id: 'r1', threadId: 't1', status: 'running' }) },
    controllers: new Map(),
    runActivities: new Map(),
    publishChat: () => {},
  } as unknown as CrewContext;

  expect(() =>
    recordChatActivity(context, 'r1', {
      id: 'native-spoofed',
      kind: 'tool',
      status: 'running',
      label: 'Running command',
    }),
  ).toThrow('reserved native- runtime prefix');

  expect(() =>
    recordChatActivity(
      context,
      'r1',
      {
        id: 'native-allowed',
        kind: 'tool',
        status: 'running',
        label: 'Running command',
      },
      { runtime: true },
    ),
  ).not.toThrow();
});
