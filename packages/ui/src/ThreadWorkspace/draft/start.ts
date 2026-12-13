import { create } from 'zustand';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { clearDraftTarget } from './target.ts';
import type { Conversation } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/types.ts';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { composerState, updateComposer, emptyComposer } from '@/ChatView/composer-state.ts';
import { sendComposerDraft } from '@/ChatView/composer-send.ts';

const starting = create<ReadonlySet<string>>(() => new Set<string>());
export const useStarting = (key: string) => starting((state) => state.has(key));

// The POST receipt is authoritative even when the next snapshot is unavailable.
// Keep the baseline immutable. The next good workspace read replaces this projection.
export const showReceipt = (chat: Conversation) =>
  useWorkspaceStore.setState(({ data }) => {
    if (!data || data.conversations?.some((c) => c.id === chat.id)) return {};
    const prior = (data.conversations ?? []).map((c) =>
      chat.handoff &&
      c.id === chat.handoff.threadId &&
      c.nextStep?.messageId === chat.handoff.messageId
        ? { ...c, archived: true, pinned: false, nextStep: undefined }
        : c,
    );
    return { data: { ...data, conversations: [...prior, chat] } };
  });

/** A transient draft never impersonates a persisted conversation. Move the captured
 * payload to its actual owner before dispatch so every retry uses that owner's receipt. */
export const startThread = async (
  draftKey: string,
  action: Action,
  participants: string[],
  leadId: string,
  cardId: string | null,
  title: string,
) => {
  const draft = composerState(draftKey).draft;
  if (starting.getState().has(draftKey) || (!draft.text.trim() && !draft.files.length)) return;
  if (draft.text.trim().length > 8000)
    throw new Error('Messages can contain at most 8,000 characters.');
  starting.setState((state) => new Set(state).add(draftKey), true);
  try {
    let chat: Conversation;
    try {
      chat = (await action(
        '/conversations',
        'POST',
        {
          title: (
            title.trim() ||
            draft.text.trim().split('\n')[0] ||
            draft.files[0]?.name ||
            'Conversation'
          ).slice(0, 120),
          participants,
          leadId,
          cardId,
        },
        undefined,
        { errorToast: false },
      )) as Conversation;
    } catch (error) {
      if (!(error instanceof ActionRefreshError)) throw error;
      chat = error.result as Conversation;
      showReceipt(chat);
    }
    updateComposer(chat.id, (state) => ({ ...state, draft }));
    if (composerState(draftKey).draft === draft) clearDraftTarget(draftKey);
    updateComposer(draftKey, (state) => (state.draft === draft ? emptyComposer : state));
    await sendComposerDraft(chat.id, action, { allowNextStep: !!cardId });
    return chat.id;
  } finally {
    starting.setState((state) => {
      const active = new Set(state);
      active.delete(draftKey);
      return active;
    }, true);
  }
};
