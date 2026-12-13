import { beforeEach, expect, it, vi } from 'vitest';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { ApiHttpError } from '@/api-errors.ts';
import { composerState, changeComposer, useComposerStore } from '@/ChatView/composer-state.ts';
import { keepFirstDraft } from '../draft/ResumeJob.tsx';
import { startThread } from '../draft/start.ts';
import type { Action } from '@/WorkspaceStore/types.ts';

const key = 'draft:juniper:';
const start = (action: Action) => startThread(key, action, ['writer'], 'writer', 'juniper', '');
beforeEach(() => {
  useComposerStore.setState({ threads: {} });
  changeComposer(key, 'Review the brief', []);
});

it('dispatches once on the real ID even after two concurrent submits and stale refreshes', async () => {
  const action = vi
    .fn<Action>()
    .mockRejectedValueOnce(new ActionRefreshError({ id: 'real' }, new Error('offline')))
    .mockRejectedValueOnce(new ActionRefreshError({}, new Error('offline')));
  expect(await Promise.all([start(action), start(action)])).toEqual(['real', undefined]);
  expect(action.mock.calls.map((args) => args[0])).toEqual([
    '/conversations',
    '/conversations/real/messages',
  ]);
  expect(action.mock.calls[0][2]).toMatchObject({
    participants: ['writer'],
    cardId: 'juniper',
    title: 'Review the brief',
  });
  expect(action.mock.calls[1][2]).toMatchObject({
    allowNextStep: true,
    content: 'Review the brief',
    clientRequestId: expect.any(String),
  });
  expect(composerState('real').refreshNeeded).toBe(true);
  expect(composerState(key).draft.text).toBe('');
});

it('leaves a rejected create editable without sending any message', async () => {
  const action = vi.fn<Action>().mockRejectedValue(new ApiHttpError(400, 'Unknown participant'));
  await expect(start(action)).rejects.toThrow('Unknown participant');
  expect(action).toHaveBeenCalledTimes(1);
  expect(composerState(key).draft.text).toBe('Review the brief');
});

it('keeps a failed message in its real conversation and preserves newer edits separately', async () => {
  const action = vi
    .fn<Action>()
    .mockImplementationOnce(async () => {
      changeComposer(key, 'New topic', []);
      return { id: 'real' };
    })
    .mockRejectedValueOnce(new ApiHttpError(400, 'Agent unavailable'));
  expect(await start(action)).toBe('real');
  expect(composerState('real').draft.text).toBe('Review the brief');
  expect(composerState(key).draft.text).toBe('New topic');
});

it('keeps a first draft separate if the crew opened a conversation during editing', () => {
  changeComposer('existing', 'Message for this agent', []);
  keepFirstDraft(key, 'existing');
  keepFirstDraft(key, 'existing');
  expect(composerState('existing').draft.text).toBe('Message for this agent');
  expect(composerState('existing').kept).toMatchObject([{ payload: { text: 'Review the brief' } }]);
  expect(composerState(key).draft.text).toBe('');
});
