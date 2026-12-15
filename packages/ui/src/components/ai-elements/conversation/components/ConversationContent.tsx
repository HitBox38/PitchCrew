import type { ConversationContentProps } from '../types.ts';
import {
  MessageScrollerContent,
  MessageScrollerViewport,
} from '@pitchcrew/design-system/message-scroller';

// The header scrolls with the messages but stays outside the log, so entries loaded in front of
// the first message keep the reader's place instead of pushing it down.
export const ConversationContent = ({
  scrollClassName,
  header,
  ...props
}: ConversationContentProps) => (
  <MessageScrollerViewport className={scrollClassName}>
    {header}
    <MessageScrollerContent {...props} />
  </MessageScrollerViewport>
);
