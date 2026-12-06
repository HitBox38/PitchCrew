import { useRef } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { useQuestionComposer } from '@/UserQuestions/hooks/useQuestionComposer.ts';
import { useComposerViewport } from '@/ChatView/hooks/useComposerViewport.ts';
import { conversationInputState } from '../composer-actions.ts';
import type { ChatViewModel } from '../types.ts';
import { ChatComposer } from './ChatComposer.tsx';

/** The question is the current input; ordinary drafts remain mounted and keep their files. */
export const ConversationInput = (props: ChatViewModel) => {
  const composerRef = useRef<HTMLElement>(null);
  useComposerViewport(composerRef, props.thread);
  const view = conversationInputState(props);
  const hidden = useQuestionComposer(
    composerRef,
    view.answering,
    view.questionId,
    props.draft,
    props.thread,
    view.draftCount,
  );
  if (props.readOnly) return <div className="chat-readonly">{view.readOnlyMessage}</div>;
  return (
    <>
      {hidden ? (
        <div className="chat-question-compose-switch">
          <Button variant="ghost" onClick={props.writeMessage}>
            Write a message for later
          </Button>
        </div>
      ) : null}
      <ChatComposer
        {...props}
        questions={props.queueQuestions}
        hidden={hidden}
        composerRef={composerRef}
        openQuestion={view.pendingId ? () => props.answerQuestion(view.pendingId!) : undefined}
      />
    </>
  );
};
