import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Conversation, Snapshot } from '@pitchcrew/core';

const { action } = vi.hoisted(() => ({ action: vi.fn(async () => undefined) }));
vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: unknown) => unknown) => select({ action, working: false }),
}));
const { useQueueRuntimeSwitch } = await import('../hooks/useQueueRuntimeSwitch.ts');
const thread: Conversation = {
  id: 'thread',
  title: 'Pinned chat',
  kind: 'direct',
  participants: ['writer'],
  leadId: 'writer',
  cardId: null,
  createdBy: 'user',
  createdAt: '',
  updatedAt: '',
  archived: false,
  pinned: false,
  configurations: {
    writer: {
      runtime: 'claude-code',
      browserMode: 'supervised',
      model: 'old-model',
      reasoning: 'high',
    },
  },
};
const data = {
  conversations: [thread],
  runtimes: [
    { id: 'claude-code', available: true, usageLimit: { resetAt: null } },
    { id: 'demo', available: true },
  ],
} as Snapshot;
it('switches only the chat runtime, preserving browser permission and resetting incompatible model settings', async () => {
  let state!: ReturnType<typeof useQueueRuntimeSwitch>;
  const Probe = ({ capture }: { capture: (value: typeof state) => void }) => {
    capture(useQueueRuntimeSwitch(thread, 'writer', data));
    return null;
  };
  renderToStaticMarkup(
    createElement(Probe, {
      capture: (value) => {
        state = value;
      },
    }),
  );
  expect(state.choices.map((runtime) => runtime.id)).toEqual(['demo']);
  await state.save();
  expect(action).toHaveBeenCalledWith('/conversations/thread', 'PUT', {
    configurations: {
      writer: { runtime: 'demo', browserMode: 'supervised', model: '', reasoning: null },
    },
  });
});
