import { TranscriptMessageContent } from './TranscriptMessageContent.tsx';
import { TranscriptMessageMeta } from './TranscriptMessageMeta.tsx';
import { MemoryUsed } from './MemoryUsed.tsx';
import { AnimatedMessage } from '@/ChatView/constants.ts';
import type { MessageTranscriptProps } from '@/ChatView/types.ts';
import type { ChatMessage } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { BriefcaseBusiness, LoaderCircle } from 'lucide-react';
import { ReplyActions } from './ReplyActions.tsx';
import { useSendFlightLanding } from '../hooks/useSendFlightLanding.ts';
import { pendingSendId, transcriptKey } from '../send-flight.ts';
import { transcriptMessagePresentation } from '../transcript-entry.ts';

type TranscriptMessageProps = Omit<MessageTranscriptProps, 'messages'> & {
  message: ChatMessage;
  continued?: boolean;
  timestamp?: string;
  /** New since the page opened; saved history never replays an entrance. */
  entering?: boolean;
};

export const TranscriptMessage = (props: TranscriptMessageProps) => {
  const { message, data, name, thread, onOpenCard, answerQuestion, continued } = props;
  const pendingFlight = !!pendingSendId(transcriptKey(message.id));
  const view = transcriptMessagePresentation({
    message,
    data,
    streamingIds: props.streamingIds,
    reduced: props.reduced,
    thread,
    continued,
    entering: props.entering,
    pendingFlight,
  });
  const { job } = view;
  useSendFlightLanding(thread, message.id);
  return (
    <AnimatedMessage
      // A pending copy's entrance is the bubble flying in from the composer.
      initial={view.initial}
      animate={{ opacity: 1, y: 0 }}
      from={view.from}
      className={`chat-message ${view.isSystem ? 'chat-system' : ''}`}
      data-continued={view.dataContinued}
      data-chat-message-id={message.id}
    >
      <TranscriptMessageMeta
        message={message}
        data={data}
        name={name}
        thread={thread}
        continued={continued}
        timestamp={props.timestamp}
        fromAgent={view.fromAgent}
        participants={props.participants}
        conversation={props.conversation}
      />
      <TranscriptMessageContent
        message={message}
        data={data}
        streaming={view.streaming}
        answerQuestion={answerQuestion}
      />
      <MemoryUsed message={message} data={data} />
      {view.unsent ? <span className="chat-message-delivery">Not sent · cancelled</span> : null}
      {view.showReplyActions ? (
        <ReplyActions
          message={message}
          senderName={name(message.from)}
          readOnly={props.readOnly}
          onReply={props.replyToMessage}
        />
      ) : null}
      {view.streaming ? (
        <span className="chat-stream-status ml-7.5 flex items-center gap-1.5 text-detail text-muted-foreground">
          <LoaderCircle size={12} className="spin" /> Replying…
        </span>
      ) : null}
      {job ? (
        <Button
          variant="ghost"
          className="chat-job-link"
          data-same-job={view.sameJob}
          onClick={() => onOpenCard(job.id)}
        >
          <BriefcaseBusiness size={12} /> {job.company} · {job.title}
        </Button>
      ) : null}
    </AnimatedMessage>
  );
};
