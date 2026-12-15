import { Button } from '@pitchcrew/design-system/button';
import { Conversation } from '@/components/ai-elements/conversation/components/Conversation.tsx';
import { ConversationContent } from '@/components/ai-elements/conversation/components/ConversationContent.tsx';
import { ConversationScrollButton } from '@/components/ai-elements/conversation/components/ConversationScrollButton.tsx';
import { ChatDocumentStyles } from '@/ChatView/components/ChatDocumentStyles.tsx';
import { SubmissionVerification } from '@/ChatView/components/SubmissionVerification.tsx';
import { useOpenQuestionId } from '@/UserQuestions/QuestionDockProvider.tsx';
import { emptyThread, visibleEntries } from './entries.ts';
import { useFocusRun } from './useFocusRun.ts';
import { ThreadLog } from './ThreadLog.tsx';
import { useConversationHistory } from '@/ChatView/hooks/useConversationHistory.ts';
import { usePendingSends } from '@/ChatView/send-flight.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { JobOrigin } from '../jobs/JobOrigin.tsx';
import { ThreadWelcome } from './ThreadWelcome.tsx';
import { NextStep } from './NextStep.tsx';
import { useThreadFrame } from '../context.ts';
import { ThreadTools } from './ThreadTools.tsx';
import { FindMessages } from './FindMessages.tsx';
import { useMessageFinder } from './useMessageFinder.ts';
import { useEarlierTurns } from './useEarlierTurns.ts';
import { useHoldReadingRow } from './hold-reading-row.ts';
import { HistoryDivider } from './HistoryDivider.tsx';

export const ThreadTimeline = ({ chat }: { chat: ChatViewModel }) => {
  const { page: shown, total, loading, error, retry } = useConversationHistory(chat);
  const earlier = useEarlierTurns(chat, shown);
  const holdReadingRow = useHoldReadingRow(
    chat.thread,
    !loading,
    earlier.loading,
    earlier.items.length,
  );
  const roundIds = [...earlier.roundIds, ...(shown.roundIds ?? [])];
  const page = { ...shown, older: earlier.older, roundIds };
  const pending = usePendingSends((state) => !!state[chat.thread]);
  const finder = useMessageFinder();
  const { section } = useThreadFrame();
  const items = visibleEntries([...earlier.items, ...shown.items], useOpenQuestionId());
  useFocusRun(chat.focusRunId, loading, shown.items);
  const empty = emptyThread(chat, { loading, error, total, pending });
  return (
    <>
      <ThreadTools chat={chat} find={finder.show} />
      <ChatDocumentStyles controller={chat} />
      <SubmissionVerification
        {...chat}
        browserPanel={section ? { ...chat.browserPanel, available: false } : chat.browserPanel}
      />
      {finder.open ? (
        <FindMessages {...finder} items={items} paged={!!page.older || !page.latest} />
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
            header={
              page.older ? (
                <HistoryDivider
                  busy={earlier.loading}
                  error={earlier.error}
                  onClick={() => {
                    holdReadingRow();
                    earlier.load();
                  }}
                >
                  {earlier.loading ? 'Loading earlier turns…' : 'Load earlier turns'}
                </HistoryDivider>
              ) : null
            }
          >
            {chat.attached && !page.older ? <JobOrigin card={chat.attached} /> : null}
            {empty ? <ThreadWelcome chat={chat} /> : null}
            <ThreadLog chat={chat} page={{ ...page, items }} earlier={earlier.items} />
            {page.latest ? null : (
              <HistoryDivider
                busy={'pending' in page && !!page.pending}
                onClick={() => page.navigate(null)}
              >
                {'pending' in page && page.pending ? 'Loading latest turns…' : 'Show latest turns'}
              </HistoryDivider>
            )}
            {page.latest && !pending && <NextStep key={chat.thread} />}
          </ConversationContent>
          {page.latest && !empty ? <ConversationScrollButton className="tc-jump" /> : null}
        </Conversation>
      )}
    </>
  );
};
