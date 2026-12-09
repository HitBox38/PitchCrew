import { mergeChatState, retainLiveThinking } from './chat-state.ts';
import { api } from '@/api.ts';
import { subscribeChatStream } from '@/chat-stream.ts';
import type { ChatStreamState, Snapshot } from '@pitchcrew/core';
import { applyWorkspaceDelta, type WorkspaceDelta } from '@pitchcrew/core/workspace-delta';
import type { WorkspaceSet } from './types.ts';
import { reconcileComposerReceipts } from '@/ChatView/composer-receipts.ts';
import { shareEqual } from '@/lib/share-equal.ts';

type WorkspaceBody = Snapshot | WorkspaceDelta;
type WorkspaceRead = { body: WorkspaceBody | undefined; etag: string | null };
type WorkspaceBaseline = { snapshot: Snapshot; etag: string | null };
const isDelta = (body: WorkspaceBody): body is WorkspaceDelta => 'kind' in body;

// Without its stream, the client asks for streaming text and activity in the snapshot instead.
const readWorkspace = async (
  etag: string | null,
  live: boolean,
  signal?: AbortSignal,
): Promise<WorkspaceRead> => {
  let receivedEtag: string | null = null;
  const path = `/snapshot?view=workspace${live ? '&live=1' : ''}`;
  const body = await api<WorkspaceBody>(path, 'GET', undefined, signal, {
    etag,
    workspaceDelta: true,
    updateEtag: (value) => {
      receivedEtag = value;
    },
  });
  return { body, etag: receivedEtag };
};

export const createWorkspaceSync = (set: WorkspaceSet) => {
  let chatState: ChatStreamState | null = null;
  let stopSync: (() => void) | undefined;
  let baseline: WorkspaceBaseline | null = null;
  let generation = 0;
  let requested = 0;
  let applied = 0;
  const invalidateBaseline = () => {
    baseline = null;
    generation += 1;
  };
  // Unchanged parts keep their identity, so views that did not change skip rendering.
  const applySnapshot = (snapshot: Snapshot) =>
    set(({ data }) => ({
      data: shareEqual(data, retainLiveThinking(data, mergeChatState(snapshot, chatState))),
      error: '',
    }));
  const refresh = async (signal?: AbortSignal) => {
    const request = ++requested;
    const base = baseline;
    let epoch = generation;
    const outdated = () => signal?.aborted || request < applied;
    try {
      const live = chatState === null;
      let { body, etag } = await readWorkspace(base?.etag ?? null, live, signal);
      if (outdated()) return;
      // The stream dropped during a read without live fields; its streaming text may be older.
      if (!live && chatState === null) {
        epoch = generation;
        ({ body, etag } = await readWorkspace(null, true, signal));
        if (outdated()) return;
      }
      let snapshot: Snapshot | undefined;
      if (body && isDelta(body)) {
        if (base && base.etag === body.base && epoch === generation) {
          try {
            snapshot = applyWorkspaceDelta(base.snapshot, body);
          } catch {
            // A patch without an applicable base is recovered as a full read.
          }
        }
        if (!snapshot) {
          epoch = generation;
          ({ body, etag } = await readWorkspace(null, chatState === null, signal));
          if (outdated()) return;
          if (!body || isDelta(body)) throw new Error('Could not reload the workspace snapshot.');
          snapshot = body;
        }
      } else snapshot = body;

      if (snapshot) {
        applied = request;
        const previousSnapshot = baseline?.snapshot;
        // The patch base is the persisted response, without the live chat overlay.
        baseline = { snapshot, etag: epoch === generation ? etag : null };
        if (snapshot !== previousSnapshot) applySnapshot(snapshot);
        else set((state) => (state.error ? { error: '' } : state));
      } else if (epoch === generation) {
        if (base === baseline) applied = request;
        set((state) => (state.error ? { error: '' } : state));
      }
    } catch (error) {
      if (!outdated()) throw error;
    }
  };
  const startSync = () => {
    if (stopSync) return stopSync;
    let active = true;
    let reconcileAfterReconnect = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const unsubscribe = subscribeChatStream(
      (state) => {
        if (!active) return;
        if (reconcileAfterReconnect) {
          reconcileAfterReconnect = false;
          void reconcileComposerReceipts();
        }
        chatState = state;
        set(({ data }) => ({ data: data ? shareEqual(data, mergeChatState(data, state)) : data }));
      },
      () => {
        if (active) {
          reconcileAfterReconnect = true;
          chatState = null;
          invalidateBaseline();
        }
      },
    );
    const poll = async () => {
      try {
        await refresh(controller.signal);
      } catch (error) {
        if (active)
          set({
            error: error instanceof Error ? error.message : 'Could not connect to the daemon.',
          });
      } finally {
        if (active) timer = setTimeout(poll, 2000);
      }
    };
    stopSync = () => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      controller.abort();
      unsubscribe();
      chatState = null;
      invalidateBaseline();
      stopSync = undefined;
    };
    void poll();
    return stopSync;
  };
  return { refresh, startSync };
};
