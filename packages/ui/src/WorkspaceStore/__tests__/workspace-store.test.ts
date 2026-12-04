import { api } from '@/api.ts';
import { subscribeChatStream } from '@/chat-stream.ts';
import type { ChatMessage, ChatStreamState, Snapshot } from '@pitchcrew/core';
import type { WorkspaceDelta } from '@pitchcrew/core/workspace-delta';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkspaceStore } from '../index.ts';
import { ActionRefreshError } from '../action-errors.ts';
import { composerState, emptyComposer, useComposerStore } from '@/ChatView/composer-state.ts';
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

vi.mock('@/api.ts', () => ({ api: vi.fn() }));
vi.mock('@/chat-stream.ts', () => ({ subscribeChatStream: vi.fn() }));

const snapshot: Snapshot = {
  routines: [],
  starterSkillErrors: [],
  cards: [],
  roles: [],
  skills: [],
  skillProposals: [],
  runs: [],
  approvals: [],
  computerApprovals: [],
  events: [],
  profile: [],
  runtimes: [],
  dataDirectory: '/fictional/workspace',
  demoAvailable: true,
  messages: [],
  streamingMessages: [],
  proposals: [],
  tasks: [],
  connectors: [],
};
const message: ChatMessage = {
  id: 'fixture',
  threadId: 'scout',
  from: 'scout',
  to: 'user',
  content: 'A live reply',
  cardId: null,
  runId: 'run-fixture',
  createdAt: '',
};
const stream: ChatStreamState = { messages: [], streamingMessages: [message] };

let stop: (() => void) | undefined;
const unsubscribe = vi.fn();
beforeEach(() => {
  useComposerStore.setState({ threads: {} });
  vi.useFakeTimers();
  vi.mocked(api).mockReset().mockResolvedValue(snapshot);
  vi.mocked(subscribeChatStream).mockReset().mockReturnValue(unsubscribe);
  unsubscribe.mockClear();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('workspace store', () => {
  it('refreshes browser approval decisions without losing streamed replies', async () => {
    const approval: Snapshot['computerApprovals'][number] = {
      id: 'approval-fixture',
      runId: 'run-fixture',
      roleId: 'scout',
      cardId: null,
      action: { kind: 'navigate', url: 'https://example.com/jobs' },
      reason: 'Inspect a fictional listing',
      page: { url: 'about:blank', title: '', text: '', screenshot: '', digest: 'page-fixture' },
      digest: 'action-fixture',
      status: 'pending',
      error: '',
      createdAt: '',
      decidedAt: null,
    };
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      args[4]?.updateEtag('W/"before"');
      return { ...snapshot, computerApprovals: [approval] };
    });
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const [onState] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    expect(store.getState().data?.computerApprovals).toEqual([approval]);
    const decided = { ...approval, status: 'approved' as const };
    vi.mocked(api)
      .mockResolvedValueOnce(decided)
      .mockImplementationOnce(async (...args) => {
        expect(args[4]).toMatchObject({ etag: 'W/"before"', workspaceDelta: true });
        args[4]?.updateEtag('W/"after"');
        return {
          kind: 'workspace-delta',
          base: 'W/"before"',
          patch: {
            fields: {
              computerApprovals: {
                rows: { update: [[0, { fields: { status: { value: 'approved' } } }]] },
              },
              streamingMessages: {
                rows: { insert: [[0, { ...message, id: 'persisted-overlay' }]] },
              },
            },
          },
        } satisfies WorkspaceDelta;
      });
    await store.getState().action('/computer-approvals/approval-fixture/decide', 'POST', {
      approved: true,
    });
    expect(api).toHaveBeenCalledWith('/computer-approvals/approval-fixture/decide', 'POST', {
      approved: true,
    });
    expect(store.getState().data?.computerApprovals).toEqual([decided]);
    expect(store.getState().data?.streamingMessages).toEqual([message]);
  });

  it('preserves early and newer streamed replies across polling and action reloads', async () => {
    const initial = deferred<Snapshot>();
    vi.mocked(api).mockReturnValueOnce(initial.promise);
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    const [onState] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    expect(store.getState().data).toBeNull();
    initial.resolve(snapshot);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().data?.streamingMessages).toEqual([message]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().data?.streamingMessages).toEqual([message]);
    onState({ messages: [message], streamingMessages: [] });
    await store.getState().action('/chat/scout', 'POST', { content: 'Hello' });
    expect(store.getState().data?.messages).toEqual([message]);
    expect(store.getState().data?.streamingMessages).toEqual([]);
  });

  it('falls back to polling on disconnect and restores the stream after reconnect', async () => {
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    onDisconnect();
    const completed = { ...snapshot, messages: [message] };
    vi.mocked(api).mockResolvedValue(completed);
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().data).toEqual(completed);
    onState(stream);
    expect(store.getState().data?.streamingMessages).toEqual([message]);
  });

  it('asks polls for live streaming state only while the stream is down', async () => {
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const paths = () => vi.mocked(api).mock.calls.map(([path]) => path);
    expect(paths()).toEqual(['/snapshot?view=workspace&live=1']);
    const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    await vi.advanceTimersByTimeAsync(2000);
    expect(paths().at(-1)).toBe('/snapshot?view=workspace');
    onDisconnect();
    await vi.advanceTimersByTimeAsync(2000);
    expect(paths().at(-1)).toBe('/snapshot?view=workspace&live=1');
    onState(stream);
    await vi.advanceTimersByTimeAsync(2000);
    expect(paths().at(-1)).toBe('/snapshot?view=workspace');
  });

  it('rereads with live fields when the stream drops during a read without them', async () => {
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    const held = deferred<Snapshot>();
    const older = { ...message, content: 'An older reply' };
    vi.mocked(api)
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ ...snapshot, streamingMessages: [message] });
    await vi.advanceTimersByTimeAsync(2000);
    onDisconnect();
    // A full body built without live fields can carry streaming text from an older version.
    held.resolve({ ...snapshot, streamingMessages: [older] });
    await vi.advanceTimersByTimeAsync(0);
    const paths = vi.mocked(api).mock.calls.map(([path]) => path);
    expect(paths.slice(-2)).toEqual([
      '/snapshot?view=workspace',
      '/snapshot?view=workspace&live=1',
    ]);
    expect(store.getState().data?.streamingMessages).toEqual([message]);
  });

  it('rechecks uncertain send receipts once after reconnect without posting or consuming the current draft', async () => {
    const submission = { id: '00000000-0000-4000-8000-000000000001', intent: 'queue' as const };
    useComposerStore.setState({
      threads: {
        scout: {
          ...emptyComposer,
          draft: { ...emptyComposer.draft, text: 'New unsent text' },
          kept: [
            {
              id: 'kept',
              label: 'Send not confirmed',
              payload: { text: 'Prior send', references: [], files: [], submission },
            },
          ],
        },
      },
    });
    vi.mocked(api).mockImplementation(async (path: string) =>
      path.includes('/messages/receipts/')
        ? { request: { threadId: 'scout', submission } }
        : snapshot,
    );
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    expect(composerState('scout').kept).toHaveLength(1);
    onDisconnect();
    onState(stream);
    onState(stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(composerState('scout').kept).toEqual([]);
    expect(composerState('scout').draft.text).toBe('New unsent text');
    const reads = vi
      .mocked(api)
      .mock.calls.filter(([path]) => path.includes('/messages/receipts/'));
    expect(reads).toHaveLength(1);
    expect(reads[0][1]).toBe('GET');
    expect(vi.mocked(api).mock.calls.some((call) => call[1] === 'POST')).toBe(false);
  });

  it('uses one subscription, ignores late updates after cleanup, and can restart', async () => {
    const request = deferred<Snapshot>();
    vi.mocked(api).mockReturnValueOnce(request.promise);
    const store = createWorkspaceStore();
    const firstStop = store.getState().startSync();
    expect(store.getState().startSync()).toBe(firstStop);
    const [onState] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    const signal = vi.mocked(api).mock.calls[0]![3];
    firstStop();
    onState(stream);
    request.resolve(snapshot);
    await vi.advanceTimersByTimeAsync(4000);
    expect(signal?.aborted).toBe(true);
    expect(store.getState().data).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    stop = store.getState().startSync();
    firstStop();
    await vi.advanceTimersByTimeAsync(0);
    expect(subscribeChatStream).toHaveBeenCalledTimes(2);
    expect(store.getState().data).toEqual(snapshot);
  });

  it('reports connection errors and clears them after polling recovers', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('Offline'));
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe('Offline');
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().error).toBe('');
    expect(store.getState().data).toEqual(snapshot);
  });

  it('refreshes mutations before showing success and keeps working until all actions finish', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = createWorkspaceStore();
    const firstAction = store.getState().action('/first', 'PUT', { enabled: true }, 'Saved');
    const secondAction = store.getState().action('/second');
    expect(store.getState().working).toBe(true);
    first.resolve({ id: 'first' });
    await expect(firstAction).resolves.toEqual({ id: 'first' });
    expect(api).toHaveBeenCalledWith('/first', 'PUT', { enabled: true });
    expect(store.getState().data).toEqual(snapshot);
    expect(store.getState().toast).toBe('Saved');
    expect(store.getState().toastType).toBe('success');
    expect(store.getState().working).toBe(true);
    second.resolve({ id: 'second' });
    await secondAction;
    expect(store.getState().working).toBe(false);
  });

  it('surfaces mutation and reload failures without leaving the UI busy', async () => {
    const store = createWorkspaceStore();
    vi.mocked(api).mockRejectedValueOnce(new Error('Denied'));
    await expect(store.getState().action('/save')).rejects.toThrow('Denied');
    expect(store.getState().toast).toBe('Denied');
    expect(store.getState().toastType).toBe('error');
    expect(store.getState().working).toBe(false);
    vi.mocked(api).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Offline'));
    await expect(store.getState().action('/save', 'POST', undefined, 'Saved')).rejects.toThrow(
      'Offline',
    );
    expect(store.getState().toast).toBe('Offline');
    expect(store.getState().error).toBe('Offline');
    expect(store.getState().working).toBe(false);
  });

  it('reports an acknowledged mutation separately from a failed refresh without repeating it', async () => {
    const store = createWorkspaceStore();
    const result = { id: 'accepted-continuation', userInputId: 'question' };
    const cause = new Error('Refresh offline');
    vi.mocked(api).mockResolvedValueOnce(result).mockRejectedValueOnce(cause);
    const error = await store
      .getState()
      .action('/user-input/question/answer', 'POST', {
        text: 'My preserved answer',
      })
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ActionRefreshError);
    expect(error).toMatchObject({ mutationAccepted: true, result, cause });
    expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual([
      '/user-input/question/answer',
      '/snapshot?view=workspace&live=1',
    ]);
    expect(store.getState().toast).toBe('Refresh offline');
    expect(store.getState().working).toBe(false);
  });

  it('lets an inline caller suppress only its shared error toast, for rejection and refresh failure', async () => {
    const store = createWorkspaceStore();
    store.getState().setToast('Unrelated notice', 'info');
    const rejected = new Error('Server rejected the answer');
    vi.mocked(api).mockRejectedValueOnce(rejected);
    await expect(
      store
        .getState()
        .action('/user-input/question/answer', 'POST', {}, undefined, { errorToast: false }),
    ).rejects.toBe(rejected);
    expect(store.getState().toast).toBe('Unrelated notice');
    expect(api).toHaveBeenCalledTimes(1);
    expect(store.getState().working).toBe(false);
    vi.mocked(api)
      .mockResolvedValueOnce({ id: 'accepted' })
      .mockRejectedValueOnce(new Error('Offline'));
    await expect(
      store
        .getState()
        .action('/user-input/question/cancel', 'POST', {}, undefined, { errorToast: false }),
    ).rejects.toBeInstanceOf(ActionRefreshError);
    expect(store.getState().toast).toBe('Unrelated notice');
    expect(store.getState().error).toBe('Offline');
    expect(api).toHaveBeenCalledTimes(3);
    expect(store.getState().working).toBe(false);
  });

  it('keeps data and subscribers untouched on unchanged conditional polls, including recovery', async () => {
    const store = createWorkspaceStore();
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      args[4]?.updateEtag('W/"fixture"');
      return snapshot;
    });
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const initial = store.getState().data;
    const listener = vi.fn();
    const unsubscribeStore = store.subscribe(listener);
    vi.mocked(api).mockResolvedValueOnce(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.mocked(api).mock.calls[1]?.[4]?.etag).toBe('W/"fixture"');
    expect(store.getState().data).toBe(initial);
    expect(listener).not.toHaveBeenCalled();
    vi.mocked(api).mockRejectedValueOnce(new Error('Offline'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().error).toBe('Offline');
    vi.mocked(api).mockResolvedValueOnce(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().error).toBe('');
    expect(store.getState().data).toBe(initial);
    unsubscribeStore();
  });

  it('ignores an older poll after an action applies a newer delta from the same base', async () => {
    const late = deferred<WorkspaceDelta>();
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      args[4]?.updateEtag('W/"before"');
      return snapshot;
    });
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      const response = await late.promise;
      args[4]?.updateEtag('W/"late"');
      return response;
    });
    await vi.advanceTimersByTimeAsync(2000);
    vi.mocked(api)
      .mockResolvedValueOnce({})
      .mockImplementationOnce(async (...args) => {
        args[4]?.updateEtag('W/"saved"');
        return {
          kind: 'workspace-delta',
          base: 'W/"before"',
          patch: { fields: { demoAvailable: { value: false } } },
        } satisfies WorkspaceDelta;
      });
    await store.getState().action('/save');
    late.resolve({
      kind: 'workspace-delta',
      base: 'W/"before"',
      patch: { fields: { dataDirectory: { value: '/fictional/stale' } } },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().data).toEqual({ ...snapshot, demoAvailable: false });
    vi.mocked(api).mockResolvedValueOnce(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.mocked(api).mock.calls.at(-1)?.[4]?.etag).toBe('W/"saved"');
  });

  it('recovers an inapplicable delta with one full read and does not repeat an accepted write', async () => {
    const store = createWorkspaceStore();
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      args[4]?.updateEtag('W/"before"');
      return snapshot;
    });
    await store.getState().reload();
    const complete = { ...snapshot, demoAvailable: false };
    vi.mocked(api)
      .mockResolvedValueOnce({ id: 'accepted' })
      .mockResolvedValueOnce({
        kind: 'workspace-delta',
        base: 'W/"wrong"',
      })
      .mockResolvedValueOnce(complete);
    await expect(store.getState().action('/save')).resolves.toEqual({ id: 'accepted' });
    expect(store.getState().data).toEqual(complete);
    expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual([
      '/snapshot?view=workspace&live=1',
      '/save',
      '/snapshot?view=workspace&live=1',
      '/snapshot?view=workspace&live=1',
    ]);
    expect(vi.mocked(api).mock.calls.at(-1)?.[4]?.etag).toBeNull();
  });

  it('treats an unchanged validation of the current base as newer than an earlier read', async () => {
    const store = createWorkspaceStore();
    vi.mocked(api).mockImplementationOnce(async (...args) => {
      args[4]?.updateEtag('W/"before"');
      return snapshot;
    });
    await store.getState().reload();
    const late = deferred<WorkspaceDelta>();
    vi.mocked(api).mockReturnValueOnce(late.promise).mockResolvedValueOnce(undefined);
    const earlier = store.getState().reload();
    await store.getState().reload();
    late.resolve({
      kind: 'workspace-delta',
      base: 'W/"before"',
      patch: { fields: { demoAvailable: { value: false } } },
    });
    await earlier;
    expect(store.getState().data).toEqual(snapshot);
  });

  it('forces full polling after stream disconnect even when an old request finishes later', async () => {
    const request = deferred<Snapshot | undefined>();
    vi.mocked(api)
      .mockImplementationOnce(async (...args) => {
        args[4]?.updateEtag('W/"fixture"');
        return snapshot;
      })
      .mockImplementationOnce(async (...args) => {
        const result = await request.promise;
        args[4]?.updateEtag('W/"old"');
        return result;
      });
    const store = createWorkspaceStore();
    stop = store.getState().startSync();
    await vi.advanceTimersByTimeAsync(0);
    const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
    onState(stream);
    await vi.advanceTimersByTimeAsync(2000);
    onDisconnect();
    request.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.mocked(api).mock.calls[2]?.[4]?.etag).toBeNull();
    expect(store.getState().data?.streamingMessages).toEqual([]);
  });

  it('retains filters and bounded recents when navigation closes panels', () => {
    const storage = { getItem: vi.fn(() => '["old",123]'), setItem: vi.fn() };
    vi.stubGlobal('localStorage', storage);
    const store = createWorkspaceStore();
    expect(store.getState().recentIds).toEqual(['old']);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'a']) store.getState().openCard(id);
    store.getState().setQuery('fictional');
    store.getState().setShowClosed(true);
    store.getState().setAdd(true);
    store.getState().setRoleId('writer');
    store.getState().closePanels();
    expect(store.getState()).toMatchObject({
      selectedId: null,
      roleId: null,
      add: false,
      query: 'fictional',
      showClosed: true,
      recentIds: ['a', 'e', 'd', 'c', 'b'],
    });
    expect(storage.setItem).toHaveBeenLastCalledWith(
      'pitchcrew-recent-jobs',
      '["a","e","d","c","b"]',
    );
  });
});

it('recovers newer persisted compact history without losing active streaming replies', async () => {
  const older = { revision: '10:20:1', threads: { scout: { count: 1, incomingAt: '' } } };
  const newer = { revision: '11:22:1', threads: { scout: { count: 2, incomingAt: '' } } };
  vi.mocked(api).mockResolvedValue({
    ...snapshot,
    workspace: true,
    messageHistory: newer,
    messages: [message],
  });
  const store = createWorkspaceStore();
  stop = store.getState().startSync();
  const [onState] = vi.mocked(subscribeChatStream).mock.calls[0]!;
  onState({ messages: [], messageHistory: older, streamingMessages: [message] });
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getState().data?.messages).toEqual([message]);
  expect(store.getState().data?.messageHistory).toEqual(newer);
  onState({ messages: [], messageHistory: older, streamingMessages: [message] });
  expect(store.getState().data?.messages).toEqual([message]);
  expect(store.getState().data?.streamingMessages).toEqual([message]);
});

it('marks only the affected jobs pending synchronously, through response and snapshot refresh', async () => {
  const request = deferred<unknown>();
  const refresh = deferred<Snapshot>();
  vi.mocked(api).mockReturnValueOnce(request.promise).mockReturnValueOnce(refresh.promise);
  const store = createWorkspaceStore();
  const saving = store
    .getState()
    .action('/cards/fictional/status', 'POST', { state: 'shortlisted' });
  expect(store.getState().pendingJobActions.fictional).toEqual([
    expect.objectContaining({ label: 'Moving to Shortlisted…', targetState: 'shortlisted' }),
  ]);
  expect(store.getState().pendingJobActions.other).toBeUndefined();
  request.resolve({});
  await Promise.resolve();
  expect(store.getState().pendingJobActions.fictional).toHaveLength(1);
  refresh.resolve(snapshot);
  await saving;
  expect(store.getState().pendingJobActions).toEqual({});
});

it('tracks overlapping starts independently and clears failed job requests', async () => {
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const store = createWorkspaceStore();
  const one = store.getState().action('/queue/actions', 'POST', { cardId: 'one', action: 'draft' });
  const two = store
    .getState()
    .action('/cards/two/application-context/extract', 'POST', { roleId: 'writer' });
  expect(store.getState().pendingJobActions.one?.[0]?.label).toBe('Starting agent…');
  expect(store.getState().pendingJobActions.two?.[0]?.label).toBe('Starting source extraction…');
  first.resolve({});
  await one;
  expect(store.getState().pendingJobActions.one).toBeUndefined();
  expect(store.getState().pendingJobActions.two).toHaveLength(1);
  second.resolve({});
  vi.mocked(api).mockRejectedValueOnce(new Error('Refresh failed'));
  await expect(two).rejects.toThrow('Refresh failed');
  expect(store.getState().pendingJobActions).toEqual({});
  expect(store.getState().working).toBe(false);
});

it('marks job actions on their job only and keeps working for workspace-wide calls and the job editor', async () => {
  const data: Snapshot = {
    ...snapshot,
    runs: [{ id: 'run', cardId: 'stopped' } as Snapshot['runs'][number]],
    // A run the stream has started but no refresh has listed yet.
    activityRuns: [{ id: 'started', cardId: 'starting' } as Snapshot['runs'][number]],
    cards: [
      {
        id: 'resolved',
        submissionAttempts: [{ id: 'attempt' }],
      } as unknown as Snapshot['cards'][number],
    ],
    approvals: [{ id: 'approval', cardId: 'submitted' } as Snapshot['approvals'][number]],
  };
  // Each action's refresh returns the same jobs, so the next action can find its card.
  vi.mocked(api).mockResolvedValue(data);
  const store = createWorkspaceStore();
  store.setState({ data });
  const jobActions: [string, unknown, string, string][] = [
    ['/queue/actions', { cardId: 'queued', action: 'fit' }, 'queued', 'Starting agent…'],
    ['/cards/moved/move', { state: 'withdrawn' }, 'moved', 'Moving to Withdrawn…'],
    ['/runs/run/cancel', undefined, 'stopped', 'Stopping agent…'],
    ['/runs/started/cancel', undefined, 'starting', 'Stopping agent…'],
    ['/submissions/attempt/resolve', { confirmed: true }, 'resolved', 'Saving job…'],
    ['/approvals/approval/submit', { method: 'agent' }, 'submitted', 'Starting agent…'],
    ['/approvals/approval/submit', { method: 'manual' }, 'submitted', 'Saving job…'],
  ];
  for (const [path, body, cardId, label] of jobActions) {
    const request = deferred<unknown>();
    vi.mocked(api).mockReturnValueOnce(request.promise);
    const pending = store.getState().action(path, 'POST', body);
    expect(store.getState().working).toBe(false);
    expect(store.getState().pendingJobActions[cardId]).toEqual([
      expect.objectContaining({ cardId, path, label }),
    ]);
    request.resolve({});
    await pending;
    expect(store.getState().pendingJobActions).toEqual({});
  }
  for (const [path, method] of [
    ['/cards/edited', 'PUT'],
    ['/cards/deleted', 'DELETE'],
    ['/queue/settings', 'PUT'],
  ]) {
    const request = deferred<unknown>();
    vi.mocked(api).mockReturnValueOnce(request.promise);
    const pending = store.getState().action(path, method, {});
    expect(store.getState().working).toBe(true);
    expect(store.getState().pendingJobActions).toEqual({});
    request.resolve({});
    await pending;
    expect(store.getState().working).toBe(false);
  }
});

it('keeps a later job’s queued row when an earlier job’s refresh returns last', async () => {
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  const firstRefresh = deferred<Snapshot>();
  const queued = {
    ...snapshot,
    queue: { queues: [{ cardId: 'second' }] } as unknown as Snapshot['queue'],
  };
  vi.mocked(api)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(firstRefresh.promise)
    .mockResolvedValueOnce(queued);
  const store = createWorkspaceStore();
  const one = store.getState().action('/queue/actions', 'POST', { cardId: 'first', action: 'fit' });
  const two = store
    .getState()
    .action('/queue/actions', 'POST', { cardId: 'second', action: 'fit' });
  first.resolve({});
  await vi.advanceTimersByTimeAsync(0);
  second.resolve({});
  await two;
  expect(store.getState().data?.queue?.queues[0]?.cardId).toBe('second');
  expect(store.getState().pendingJobActions.first).toHaveLength(1);
  // The earlier refresh was read before the second action committed, so it must not repaint.
  firstRefresh.resolve(snapshot);
  await one;
  expect(store.getState().data?.queue?.queues[0]?.cardId).toBe('second');
  expect(store.getState().pendingJobActions).toEqual({});
  expect(store.getState().working).toBe(false);
});

it('keeps a job’s confirmed queue row through a stream drop, a late poll and an older stream frame', async () => {
  const late = deferred<WorkspaceDelta>();
  const post = deferred<unknown>();
  const queued = {
    ...snapshot,
    queue: { queues: [{ cardId: 'job' }] } as unknown as Snapshot['queue'],
  };
  let reads = 0;
  vi.mocked(api).mockImplementation(async (path, _method, _body, _signal, conditional) => {
    if (path === '/queue/actions') return post.promise;
    reads += 1;
    if (reads === 1) {
      conditional?.updateEtag('W/"before"');
      return snapshot;
    }
    if (reads === 2) {
      const response = await late.promise;
      conditional?.updateEtag('W/"late"');
      return response;
    }
    conditional?.updateEtag('W/"queued"');
    return queued;
  });
  const store = createWorkspaceStore();
  stop = store.getState().startSync();
  await vi.advanceTimersByTimeAsync(0);
  const [onState, onDisconnect] = vi.mocked(subscribeChatStream).mock.calls[0]!;
  onState(stream);
  // A poll read before the press is still in flight when the job's request is sent.
  await vi.advanceTimersByTimeAsync(2000);
  expect(reads).toBe(2);
  const pressed = store
    .getState()
    .action('/queue/actions', 'POST', { cardId: 'job', action: 'fit' });
  expect(store.getState().pendingJobActions.job).toHaveLength(1);
  // The stream drops and reconnects before the request is answered.
  onDisconnect();
  onState({ messages: [{ ...message, id: 'reply' }], streamingMessages: [] });
  post.resolve({});
  await pressed;
  // The reconnect dropped the patch base, so the action's refresh is a full read.
  expect(vi.mocked(api).mock.calls.at(-1)?.[4]?.etag).toBeNull();
  expect(store.getState().data?.queue?.queues.map((queue) => queue.cardId)).toEqual(['job']);
  expect(store.getState().data?.messages.map((item) => item.id)).toEqual(['reply']);
  expect(store.getState().pendingJobActions).toEqual({});
  // The earlier poll answers last, from before the press: it must not remove the row.
  late.resolve({
    kind: 'workspace-delta',
    base: 'W/"before"',
    patch: { fields: { queue: { value: { queues: [] } } } },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getState().data?.queue?.queues.map((queue) => queue.cardId)).toEqual(['job']);
  // A stream frame carries chat only, so even an older one leaves the queue as confirmed.
  onState(stream);
  expect(store.getState().data?.queue?.queues.map((queue) => queue.cardId)).toEqual(['job']);
  expect(store.getState().data?.streamingMessages).toEqual([message]);
  // Polling continues from the action's read.
  await vi.advanceTimersByTimeAsync(2000);
  expect(vi.mocked(api).mock.calls.at(-1)?.[4]?.etag).toBe('W/"queued"');
  expect(store.getState().data?.queue?.queues.map((queue) => queue.cardId)).toEqual(['job']);
  expect(store.getState().working).toBe(false);
});
