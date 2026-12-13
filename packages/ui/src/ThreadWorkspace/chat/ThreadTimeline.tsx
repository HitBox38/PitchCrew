import { useEffect, useRef } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { Conversation } from '@/components/ai-elements/conversation/components/Conversation.tsx';
import { ConversationContent } from '@/components/ai-elements/conversation/components/ConversationContent.tsx';
import { ConversationScrollButton } from '@/components/ai-elements/conversation/components/ConversationScrollButton.tsx';
import { ChatDocumentStyles } from '@/ChatView/components/ChatDocumentStyles.tsx';
import { SubmissionVerification } from '@/ChatView/components/SubmissionVerification.tsx';
import { useOpenQuestionId } from '@/UserQuestions/QuestionDockProvider.tsx';
import { visibleEntries } from './entries.ts';
import { ThreadLog } from './ThreadLog.tsx';
import { HistoryNavigation } from '@/ChatView/components/HistoryNavigation.tsx';
import { useConversationHistory } from '@/ChatView/hooks/useConversationHistory.ts';
import { HISTORY_PAGE_SIZE } from '@/ChatView/history.ts';
import { usePendingSends } from '@/ChatView/send-flight.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { JobOrigin } from '../jobs/JobOrigin.tsx';
import { ThreadWelcome } from './ThreadWelcome.tsx';
import { NextStep } from './NextStep.tsx';
import { useThreadFrame } from '../context.ts';
import { ThreadTools } from './ThreadTools.tsx';
import { FindMessages } from './FindMessages.tsx';
import { useMessageFinder } from './useMessageFinder.ts';

export const ThreadTimeline = ({ chat }: { chat: ChatViewModel }) => {
  const { page, total, loading, error, retry } = useConversationHistory(chat);
  const pending = usePendingSends((state) => !!state[chat.thread]);
  const finder = useMessageFinder();
  const { section } = useThreadFrame();
  const items = visibleEntries(page.items, useOpenQuestionId());
  const focused = useRef(false);
  useEffect(() => {
    if (loading || !chat.focusRunId || focused.current) return;
    const run = document.getElementById(`run-${chat.focusRunId}`);
    if (!run) return;
    focused.current = true;
    run.scrollIntoView({ block: 'center' });
    run.focus({ preventScroll: true });
  }, [loading, chat.focusRunId, page.items]);
  const empty =
    !loading &&
    !error &&
    !total &&
    !pending &&
    !chat.messages.length &&
    !chat.questions.length &&
    !chat.running.length &&
    !chat.data.delegationRounds?.some((round) => round.threadId === chat.thread);
  return (
    <>
      <ThreadTools chat={chat} find={finder.show} />
      <ChatDocumentStyles controller={chat} />
      <SubmissionVerification
        {...chat}
        browserPanel={section ? { ...chat.browserPanel, available: false } : chat.browserPanel}
      />
      {total > HISTORY_PAGE_SIZE ? <HistoryNavigation page={page} total={total} /> : null}
      {finder.open ? (
        <FindMessages {...finder} items={items} paged={total > HISTORY_PAGE_SIZE} />
      ) : null}
      {error ? (
        <div role="alert" className="tc-history-status">
          {error}{' '}
          <Button size="sm" variant="outline" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : null}
      {loading && !error ? (
        <output className="tc-history-status">Opening conversation…</output>
      ) : null}
      {loading ? null : (
        <Conversation
          key={page.anchor ?? 'latest'}
          autoScroll={page.latest && !finder.open}
          defaultScrollPosition={page.latest ? 'end' : 'start'}
          className="tc-history"
          data-empty={empty || undefined}
        >
          <ConversationContent
            aria-live="off"
            aria-label={`${chat.conversation?.title ?? chat.role.name} messages`}
            className="chat-transcript tc-timeline"
            scrollClassName="min-h-0 flex-1"
          >
            {chat.attached && !page.older ? <JobOrigin card={chat.attached} /> : null}
            {empty ? <ThreadWelcome chat={chat} /> : null}
            <ThreadLog chat={chat} page={{ ...page, items }} />
            {page.latest && !pending && <NextStep key={chat.thread} />}
          </ConversationContent>
          {page.latest && !empty ? <ConversationScrollButton className="tc-jump" /> : null}
        </Conversation>
      )}
    </>
  );
};
