import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { QuestionAnswerForm } from './components/QuestionAnswerForm.tsx';
import { QuestionToaster } from './components/QuestionToaster.tsx';
import type { PendingQuestionsProps } from './types.ts';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { questionPreview } from '@/lib/question-preview.ts';
import { activeQuestion } from './helpers.ts';
import { useQuestionReveal } from './hooks/useQuestionReveal.ts';
import { QuestionResponseRecoveries } from './components/QuestionResponseRecoveries.tsx';
import { useWriteMessage } from './QuestionDockProvider.tsx';
export const PendingQuestions = (props: PendingQuestionsProps) => {
  const active = activeQuestion(props.questions, props.activeQuestionId);
  const writeMessage = useWriteMessage();
  useQuestionReveal(active || undefined);
  return (
    <>
      <QuestionResponseRecoveries thread={props.thread} />
      <AnimatePresence initial={false} key={props.thread}>
        {props.questions.length ? (
          <QuestionToaster key="questions" reduced={props.reduced}>
            {props.questions.map((question) => {
              const open = active === question.id;
              const preview = open ? undefined : questionPreview(question);
              return (
                <Collapsible
                  key={question.id}
                  open={open}
                  onOpenChange={(expanded) =>
                    props.setActiveQuestionId(expanded ? question.id : '')
                  }
                  className="pending-user-question"
                  data-question-id={question.id}
                >
                  <CollapsibleTrigger className="pending-question-trigger">
                    <RoleAvatar agentRole={question.roleId} size="small" />
                    <span className="pending-question-label">
                      <strong>
                        {props.data.roles.find((role) => role.id === question.roleId)?.name ??
                          question.roleId}
                      </strong>{' '}
                      asks{' '}
                      {preview ? (
                        <span className="pending-question-preview" title={preview}>
                          {preview}
                        </span>
                      ) : null}
                    </span>
                    <StatusBead status="waiting" />
                    <ChevronDown className="pending-question-chevron" size={15} />
                  </CollapsibleTrigger>
                  <CollapsibleContent keepMounted>
                    <QuestionAnswerForm
                      question={question}
                      action={props.action}
                      working={props.working}
                      active={open}
                      answerOnSubmit={props.confirmChoice}
                      answerFirst={props.confirmChoice}
                      onWriteMessage={open ? writeMessage : undefined}
                    />
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </QuestionToaster>
        ) : null}
      </AnimatePresence>
    </>
  );
};
