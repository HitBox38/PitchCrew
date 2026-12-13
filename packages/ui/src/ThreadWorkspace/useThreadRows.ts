import { useMemo } from 'react';
import type { Snapshot } from '@pitchcrew/core';
import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import { buildThreads } from './threads.ts';

// Streamed tokens do not change thread metadata. Restrict sorting and history search
// to the fields consumed by conversationRows and the job/queue projections.
export const useThreadRows = (data: Snapshot, attention: readonly AttentionItem[]) => {
  const {
    cards,
    roles,
    queue,
    conversations,
    runs,
    messages,
    messageHistory,
    chatRequests,
    userInputs,
  } = data;
  const source = useMemo(
    () => ({
      cards,
      roles,
      queue,
      conversations,
      runs,
      messages,
      messageHistory,
      chatRequests,
      userInputs,
    }),
    [cards, roles, queue, conversations, runs, messages, messageHistory, chatRequests, userInputs],
  );
  const readAt = useChatPreferenceStore((state) => state.readAt);
  const rows = useMemo(() => buildThreads(source, attention, readAt), [source, attention, readAt]);
  return { rows, source };
};
