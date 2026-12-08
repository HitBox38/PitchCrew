import { TranscriptEntry } from './TranscriptEntry.tsx';
import type { ChatMessage, TranscriptItem } from '@pitchcrew/core';
import type { MessageTranscriptProps } from '@/ChatView/types.ts';
import { MessageScrollerItem } from '@pitchcrew/design-system/message-scroller';
import { InlineDelegationRound } from '@/ChatWork/components/InlineDelegationRound.tsx';
import { useTranscriptJobEvents } from '../hooks/useTranscriptJobEvents.ts';
import { useState } from 'react';
import { useOpenQuestionId } from '@/UserQuestions/QuestionDockProvider.tsx';
import { usePendingSend } from '../hooks/usePendingSend.ts';
import { usePinSent } from '../hooks/usePinSent.ts';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import { transcriptKey } from '../send-flight.ts';
import { interleaveRounds, visibleInlineRounds } from '../inline-rounds.ts';

const repliesTo = (previous: TranscriptItem | undefined, message: ChatMessage) =>
  previous?.kind === 'turn' &&
  previous.run.id === message.runId &&
  previous.run.roleId === message.from;

const continues = (items: TranscriptItem[], index: number) => {
  const item = items[index];
  return item?.kind === 'message' && repliesTo(items[index - 1], item.message);
};

export const MessageTranscript = ({
  items: sourceItems,
  edges = { oldest: true, newest: true },
  roundIds,
  ...props
}: MessageTranscriptProps & {
  items: TranscriptItem[];
  roundIds?: string[];
  /** Whether this page starts or ends the conversation, so job events show once. */
  edges?: { oldest: boolean; newest: boolean };
}) => {
  const [opened] = useState(() => new Set(sourceItems.map((item) => transcriptKey(item.id))));
  const openQuestionId = useOpenQuestionId();
  const shownItems = sourceItems.filter(
    (item) =>
      item.kind !== 'message' ||
      item.message.userInput?.kind !== 'question' ||
      item.message.userInput.id !== openQuestionId,
  );
  const items = usePendingSend(props.thread, shownItems, props.data.chatRequests, edges.newest);
  usePinSent(items, opened);
  const replyingRuns = new Set(props.data.streamingMessages.map((message) => message.runId));
  const jobEvents = useTranscriptJobEvents(props.data, props.thread, items, edges, (index) =>
    continues(items, index),
  );
  const handlers = useStableCallbacks({
    onOpenCard: props.onOpenCard,
    answerQuestion: props.answerQuestion,
    replyToMessage: (message: ChatMessage, selectionText?: string) =>
      props.replyToMessage?.(message, selectionText),
  });
  const replyHandler = props.replyToMessage ? handlers.replyToMessage : undefined;
  const rounds = visibleInlineRounds(props.data, props.thread, roundIds, edges.newest);
  const timeline = interleaveRounds(items, rounds);
  return (
    <>
      {timeline.map((entry) =>
        entry.kind === 'round' ? (
          <MessageScrollerItem
            key={`round-${entry.round.id}`}
            messageId={`round-${entry.round.id}`}
          >
            <InlineDelegationRound
              round={entry.round}
              data={props.data}
              name={props.name}
              thread={props.thread}
              action={props.action}
              working={props.working}
            />
          </MessageScrollerItem>
        ) : (
          <TranscriptEntry
            key={transcriptKey(entry.item.id)}
            {...props}
            onOpenCard={handlers.onOpenCard}
            answerQuestion={handlers.answerQuestion}
            replyToMessage={replyHandler}
            item={entry.item}
            fresh={!opened.has(transcriptKey(entry.item.id))}
            day={
              entry.index === 0 ||
              new Date(items[entry.index - 1]!.createdAt).toDateString() !==
                new Date(entry.item.createdAt).toDateString()
            }
            events={jobEvents.get(entry.item.id)}
            continued={continues(items, entry.index)}
            replying={entry.item.kind === 'turn' && replyingRuns.has(entry.item.run.id)}
          />
        ),
      )}
    </>
  );
};
