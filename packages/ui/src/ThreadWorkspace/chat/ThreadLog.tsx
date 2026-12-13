import { memo, useState } from 'react';
import { MessageScrollerItem } from '@pitchcrew/design-system/message-scroller';
import { JobEventChips } from '@/ChatView/components/JobEventChips.tsx';
import { TranscriptMessage } from '@/ChatView/components/TranscriptMessage.tsx';
import { usePendingSend } from '@/ChatView/hooks/usePendingSend.ts';
import { usePinSent } from '@/ChatView/hooks/usePinSent.ts';
import { useTranscriptJobEvents } from '@/ChatView/hooks/useTranscriptJobEvents.ts';
import { useYoung } from '@/ChatView/hooks/useYoung.ts';
import { messageDay } from '@/ChatView/helpers.ts';
import { interleaveRounds, visibleInlineRounds } from '@/ChatView/inline-rounds.ts';
import { transcriptKey } from '@/ChatView/send-flight.ts';
import { sameEntry, type TranscriptEntryProps } from '@/ChatView/transcript-entry.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { InlineDelegationRound } from '@/ChatWork/components/InlineDelegationRound.tsx';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import { WorkRibbon } from './WorkRibbon.tsx';
import {
  joinedToRun,
  messageContext,
  startsDay,
  withCompletedTurns,
  type ThreadPage,
} from './entries.ts';

export const ThreadLog = ({ chat, page }: { chat: ChatViewModel; page: ThreadPage }) => {
  const { thread, data, onOpenCard, answerQuestion, replyToMessage } = chat;
  const messageProps = messageContext(chat);
  const roundProps = { data, thread, name: chat.name, action: chat.action, working: chat.working };
  const handlers = useStableCallbacks({ onOpenCard, answerQuestion, replyToMessage });
  const [seen] = useState(() => new Set(page.items.map((item) => transcriptKey(item.id))));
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
        day={startsDay(items[index - 1], item)}
        continued={joined(index)}
        replying={item.kind === 'turn' && streaming.has(item.run.id)}
      />
    );
  });
};

const LogEntry = memo((props: TranscriptEntryProps) => {
  const { item, fresh, events, day, replying } = props;
  const young = useYoung(fresh);
  const sent = item.kind === 'message' && item.message.from === 'user';
  return (
    <MessageScrollerItem
      messageId={item.id}
      scrollAnchor={fresh && sent}
      data-young={young ? '' : undefined}
      data-continued={props.continued ? '' : undefined}
      className="tc-entry"
    >
      {day ? (
        <div className="chat-day">
          <span>{messageDay(item.createdAt)}</span>
        </div>
      ) : null}
      {events?.before ? <JobEventChips events={events.before} name={props.name} /> : null}
      {item.kind === 'turn' ? (
        <WorkRibbon run={item.run} name={props.name(item.run.roleId)} replying={replying} />
      ) : (
        <TranscriptMessage
          {...props}
          message={item.message}
          entering={fresh}
          timestamp={item.createdAt}
        />
      )}
      {events?.after ? <JobEventChips events={events.after} name={props.name} /> : null}
    </MessageScrollerItem>
  );
}, sameEntry);
