import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  AgentTask,
  ChatRequest,
  Conversation,
  Snapshot,
  WorkQueueView,
} from '@pitchcrew/core';
import { queueRuntimeOverride } from '../helpers.ts';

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
const queue = (requests: ChatRequest[], tasks: AgentTask[] = []) =>
  ({ limitRoleId: 'writer', requests, tasks }) as WorkQueueView;
const request = {
  threadId: 'thread',
  deliveries: [{ roleId: 'writer', status: 'queued' }],
} as ChatRequest;

it('targets the conversation override for an ordinary chat, including crew follow-ups', () => {
  expect(queueRuntimeOverride(queue([request]), data)).toBe(thread);
  expect(
    queueRuntimeOverride(
      queue(
        [],
        [{ threadId: 'thread', roleId: 'writer', status: 'queued', mode: 'chat' } as AgentTask],
      ),
      data,
    ),
  ).toBe(thread);
});
it('uses role settings for workflows, routines, and chats that inherit runtime', () => {
  expect(queueRuntimeOverride(queue([{ ...request, mode: 'workflow' }]), data)).toBeUndefined();
  expect(
    queueRuntimeOverride(
      queue([{ ...request, routine: { routineId: 'r', scheduledFor: '' } }]),
      data,
    ),
  ).toBeUndefined();
  expect(
    queueRuntimeOverride(queue([request]), {
      ...data,
      conversations: [{ ...thread, configurations: {} }],
    }),
  ).toBeUndefined();
});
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

it('edits the held run conversation when another pending chat also pins a runtime', () => {
  const later = { ...thread, id: 'later' };
  const held = { ...queue([{ ...request, threadId: 'later' }, request]), limitThreadId: 'thread' };
  expect(queueRuntimeOverride(held, { ...data, conversations: [later, thread] })).toBe(thread);
});
