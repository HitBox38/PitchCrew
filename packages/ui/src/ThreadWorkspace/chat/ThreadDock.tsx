import { AttentionBar } from '../AttentionBar.tsx';
import { useRef } from 'react';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { conversationInputState } from '@/ChatView/composer-actions.ts';
import { ConversationQueue } from '@/ChatView/components/ConversationQueue.tsx';
import { ComposerRecovery } from '@/ChatView/components/ComposerRecovery.tsx';
import { ComposerHint } from '@/ChatView/components/ComposerHint.tsx';
import { chatPanelPresence } from '@/ChatView/presence.ts';
import { useComposerViewport } from '@/ChatView/hooks/useComposerViewport.ts';
import { RuntimeReadinessNotice } from '@/RuntimeMaintenance/components/RuntimeReadinessNotice.tsx';
import { PendingQuestions } from '@/UserQuestions/index.tsx';
import { useQuestionComposer } from '@/UserQuestions/hooks/useQuestionComposer.ts';
import { Button } from '@pitchcrew/design-system/button';
import { BookOpen } from 'lucide-react';
import { ComposerRegion } from '../ComposerFrame.tsx';
import { useThreadFrame } from '../context.ts';
import { ThreadComposer } from './ThreadComposer.tsx';
import { RuntimeHelp } from './RuntimeHelp.tsx';

export const ThreadDock = ({ chat }: { chat: ChatViewModel }) => {
  const { current, card, app, create } = useThreadFrame();
  const ref = useRef<HTMLElement>(null);
  useComposerViewport(ref, chat.thread);
  const { answering, questionId, draftCount, readOnlyMessage } = conversationInputState(chat);
  const otherQuestion = chat.queueQuestions.find(
    (question) => question.threadId !== chat.thread,
  )?.id;
  const hidden = useQuestionComposer(
    ref,
    answering,
    questionId,
    chat.draft,
    chat.thread,
    draftCount,
  );
  chatPanelPresence.usePresent('composer-hidden', hidden && !chat.readOnly);
  return (
    <>
      {!chat.readOnly ? <RuntimeReadinessNotice {...chat} /> : null}
      <ConversationQueue {...chat} />
      <AttentionBar key={chat.thread} />
      <PendingQuestions {...chat} confirmChoice />
      {chat.readOnly ? (
        <section className="tc-readonly flex-wrap">
          <BookOpen size={15} />
          <span>{readOnlyMessage}</span>
          {card ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (current?.messageTarget) void app.openChat(current.messageTarget.id);
                else create(card.id);
              }}
            >
              Start messaging
            </Button>
          ) : null}
          {chat.running.length ? (
            <Button
              size="sm"
              variant="outline"
              disabled={chat.working}
              onClick={() =>
                void chat.action(`/conversations/${chat.thread}/stop`, 'POST').catch(() => {})
              }
            >
              Stop conversation
            </Button>
          ) : null}
        </section>
      ) : (
        <ComposerRegion regionRef={ref} hidden={hidden}>
          <RuntimeHelp chat={chat} />
          {chat.error ? (
            <p role="alert" className="form-error">
              {chat.error}
            </p>
          ) : null}
          <ComposerRecovery key={chat.thread} thread={chat.thread} />
          <ThreadComposer
            {...chat}
            questions={chat.queueQuestions}
            // Questions in this thread already sit on the composer. Point only to one elsewhere.
            answer={otherQuestion ? () => chat.answerQuestion(otherQuestion) : undefined}
          />
          <ComposerHint role={chat.role} />
        </ComposerRegion>
      )}
    </>
  );
};
