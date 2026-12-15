import { memo } from 'react';
import { MessageScrollerItem } from '@pitchcrew/design-system/message-scroller';
import { JobEventChips } from '@/ChatView/components/JobEventChips.tsx';
import { TranscriptMessage } from '@/ChatView/components/TranscriptMessage.tsx';
import { useYoung } from '@/ChatView/hooks/useYoung.ts';
import { messageDay } from '@/ChatView/helpers.ts';
import { sameEntry, type TranscriptEntryProps } from '@/ChatView/transcript-entry.ts';
import { WorkRibbon } from './WorkRibbon.tsx';

export const LogEntry = memo((props: TranscriptEntryProps) => {
  const { item, fresh, measure, events, day, replying } = props;
  const young = useYoung(fresh || Boolean(measure));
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
