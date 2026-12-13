import { Button } from '@pitchcrew/design-system/button';
import { QuestionAnswerFields } from './QuestionAnswerFields.tsx';
import { useQuestionAnswer } from '../hooks/useQuestionAnswer.ts';
import type { QuestionFormProps } from '../types.ts';

export const QuestionAnswerForm = (props: QuestionFormProps) => {
  const form = useQuestionAnswer(props);
  const cancel = (
    <Button
      variant="ghost"
      size="sm"
      aria-label="Cancel question"
      disabled={form.disabled}
      onClick={() => void form.respond(true)}
    >
      Cancel question
    </Button>
  );
  const answer = (
    <Button
      type="submit"
      size="sm"
      className="button primary small"
      disabled={form.disabled || !form.canAnswer}
    >
      Answer and continue
    </Button>
  );
  return (
    <form
      className="user-question-form"
      aria-labelledby={`question-title-${props.question.id}`}
      aria-busy={form.submitting}
      onSubmit={(event) => {
        event.preventDefault();
        void form.respond();
      }}
    >
      <QuestionAnswerFields
        question={props.question}
        form={form}
        promptOutsideForm={props.promptOutsideForm}
      />
      <div className="user-question-actions">
        {props.answerFirst && answer}
        {cancel}
        {props.onWriteMessage ? (
          <Button
            variant="ghost"
            size="sm"
            className="chat-question-compose-switch"
            onClick={props.onWriteMessage}
          >
            {props.answerFirst ? 'Message without answering' : 'Write a message for later'}
          </Button>
        ) : null}
        {!props.answerFirst && answer}
      </div>
    </form>
  );
};
