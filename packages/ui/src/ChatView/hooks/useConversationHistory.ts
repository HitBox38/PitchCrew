import type { ConversationHistoryPage } from '@pitchcrew/core';
import { transcriptRoundIds } from '@pitchcrew/core/transcript-order';
import { useMemo, useState } from 'react';
import { transcriptItems } from '@/ChatTurn/helpers.ts';
import type { MessageTranscriptProps } from '../types.ts';
import {
  displayedHistoryAnchor,
  isFollowingHistory,
  liveHistoryItems,
  remoteHistoryResult,
  resolveShownHistory,
  savedHistoryPage,
  type ShownHistory,
} from '../remote-history.ts';
import { useHistoryWindow } from './useHistoryWindow.ts';
import { useRemoteHistoryPage } from './useRemoteHistoryPage.ts';

const useLiveHistory = (
  saved: ConversationHistoryPage | null,
  following: boolean,
  data: MessageTranscriptProps['data'],
  thread: string,
) =>
  useMemo(
    () =>
      saved && following
        ? liveHistoryItems(saved, data.streamingMessages, data.runs, thread, {
            requests: data.chatRequests,
            tasks: data.tasks,
          })
        : null,
    [saved, following, data.streamingMessages, data.runs, data.chatRequests, data.tasks, thread],
  );

export const useConversationHistory = (props: MessageTranscriptProps) => {
  const { thread, data, messages } = props;
  const remote = data.messageHistory !== undefined;
  const localItems = useMemo(
    () =>
      remote
        ? []
        : transcriptItems(messages, data.runs, thread, {
            requests: data.chatRequests,
            tasks: data.tasks,
          }),
    [remote, messages, data.runs, data.chatRequests, data.tasks, thread],
  );
  const local = useHistoryWindow(localItems, props.focusRunId);
  const initialAnchor = props.focusRunId ? `turn-${props.focusRunId}` : null;
  const revision = data.messageHistory?.revision;
  const { anchor, loaded, error, navigate, reload } = useRemoteHistoryPage(
    remote,
    thread,
    initialAnchor,
    revision,
  );
  const saved = savedHistoryPage(loaded, thread);
  const displayedAnchor = displayedHistoryAnchor(loaded, saved, anchor);
  const following = isFollowingHistory(displayedAnchor, props.focusRunId, saved);
  const live = useLiveHistory(saved, following, data, thread);
  // What the latest page showed, adjusted while rendering whenever the live entries change.
  const [shown, setShown] = useState<ShownHistory | null>(null);
  const resolved = resolveShownHistory({
    shown,
    saved,
    live,
    thread,
    loaded,
    revision,
    runs: data.runs,
    savedMessages: data.messages,
  });
  if (resolved.changed) setShown(resolved.current);
  if (!remote) {
    const roundIds = transcriptRoundIds(
      localItems,
      data.chatRequests ?? [],
      (data.delegationRounds ?? []).filter((round) => round.threadId === thread),
      local,
    );
    return {
      page: { ...local, roundIds },
      total: localItems.length,
      loading: false,
      error: '',
      retry: () => {},
    };
  }
  return remoteHistoryResult({
    saved,
    current: resolved.current,
    live,
    anchor,
    displayedAnchor,
    following,
    error,
    navigate,
    retry: reload,
  });
};
