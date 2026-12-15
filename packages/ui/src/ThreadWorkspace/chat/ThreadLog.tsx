import { useMemo, useState } from 'react';
import type { TranscriptItem } from '@pitchcrew/core';
import { MessageScrollerItem } from '@pitchcrew/design-system/message-scroller';
import { usePendingSend } from '@/ChatView/hooks/usePendingSend.ts';
import { usePinSent } from '@/ChatView/hooks/usePinSent.ts';
import { useTranscriptJobEvents } from '@/ChatView/hooks/useTranscriptJobEvents.ts';
import { interleaveRounds, visibleInlineRounds } from '@/ChatView/inline-rounds.ts';
import { transcriptKey } from '@/ChatView/send-flight.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { InlineDelegationRound } from '@/ChatWork/components/InlineDelegationRound.tsx';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import { LogEntry } from './LogEntry.tsx';
import {
  joinedToRun,
  messageContext,
  startsDay,
  withCompletedTurns,
  type ThreadPage,
} from './entries.ts';

const addSeen = (seen: Set<string>, items: readonly TranscriptItem[]) => {
  for (const item of items) {
    seen.add(transcriptKey(item.id));
    if (item.kind === 'message' && item.message.runId) seen.add(`turn-${item.message.runId}`);
  }
  return seen;
};

export const ThreadLog = ({
  chat,
  page,
  earlier,
}: {
  chat: ChatViewModel;
  page: ThreadPage;
  /** Turns the reader loaded above the page: history, so they neither enter nor get pinned. */
  earlier: readonly TranscriptItem[];
}) => {
  const { thread, data, onOpenCard, answerQuestion, replyToMessage } = chat;
  const messageProps = messageContext(chat);
  const roundProps = { data, thread, name: chat.name, action: chat.action, working: chat.working };
  const handlers = useStableCallbacks({ onOpenCard, answerQuestion, replyToMessage });
  const [opened] = useState(() => addSeen(new Set(), page.items));
  const seen = useMemo(
    () => (earlier.length ? addSeen(new Set(opened), earlier) : opened),
    [opened, earlier],
  );
  const edges = { oldest: !page.older, newest: !page.newer };
  const pending = usePendingSend(thread, page.items, data.chatRequests, edges.newest);
  const items = withCompletedTurns(pending, data);
  usePinSent(items, seen);
  const joined = (index: number) => joinedToRun(items[index - 1], items[index]);
  const events = useTranscriptJobEvents(data, thread, items, edges, joined);
  const rounds = visibleInlineRounds(data, thread, page.roundIds, edges.newest);
  const streaming = new Set(data.streamingMessages.map((message) => message.runId));
  return interleaveRounds(items, rounds).map((entry) => {
    if (entry.kind === 'round') {
      const id = `round-${entry.round.id}`;
      return (
        <MessageScrollerItem key={id} messageId={id}>
          <InlineDelegationRound {...roundProps} round={entry.round} />
        </MessageScrollerItem>
      );
    }
    const { item, index } = entry;
    const key = transcriptKey(item.id);
    return (
      <LogEntry
        key={key}
        {...messageProps}
        {...handlers}
        item={item}
        events={events.get(item.id)}
        fresh={!seen.has(key)}
        measure={!opened.has(key)}
        day={startsDay(items[index - 1], item)}
        continued={joined(index)}
        replying={item.kind === 'turn' && streaming.has(item.run.id)}
      />
    );
  });
};
