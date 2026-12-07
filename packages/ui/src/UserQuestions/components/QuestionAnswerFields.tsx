import type { UserInputRequest } from '@pitchcrew/core';
import { Textarea } from '@pitchcrew/design-system/textarea';
import { QuestionOptions } from './QuestionOptions.tsx';
import type { useQuestionAnswer } from '../hooks/useQuestionAnswer.ts';
import { answerFieldMeta, submitAnswerOnKeyDown } from '../helpers.ts';
import { QuestionChoicesViewport } from './QuestionChoicesViewport.tsx';
import { QuestionAnswerFeedback } from './QuestionAnswerFeedback.tsx';
import { QuestionPrompt } from './QuestionPrompt.tsx';
import { ProposedNotePreview } from './ProposedNotePreview.tsx';

type QuestionAnswerFieldsProps = {
  question: UserInputRequest;
  form: ReturnType<typeof useQuestionAnswer>;
  promptOutsideForm?: boolean;
};

/**
 * The question and its options scroll together; the labelled free answer stays outside that
 * scrollport, directly above the actions, so it is always visible. The form owns submission. With
 * `answerOnSubmit` (Home), a field labelled "Add detail (optional)" takes no placeholder repeating it.
 */
export const QuestionAnswerFields = ({
  question,
  form,
  promptOutsideForm,
}: QuestionAnswerFieldsProps) => {
  const meta = answerFieldMeta(question, form);
  return (
    <>
      <QuestionChoicesViewport>
        {promptOutsideForm ? null : <QuestionPrompt question={question} labelled />}
        {meta.proposedNote !== null ? (
          <ProposedNotePreview key={question.id} content={meta.proposedNote} />
        ) : null}
        {meta.showMultiSelectHint ? <small>Choose any that apply.</small> : null}
        <QuestionOptions
          question={question}
          selected={form.selected}
          disabled={form.disabled}
          choose={form.choose}
        />
      </QuestionChoicesViewport>
      <div className="user-question-custom">
        <label htmlFor={`answer-${question.id}`} className="user-question-custom-label">
          {meta.label}
        </label>
        <Textarea
          id={`answer-${question.id}`}
          data-question-answer-target="true"
          className="user-question-answer-input"
          value={form.text}
          readOnly={form.disabled}
          aria-readonly={form.disabled}
          aria-invalid={!!form.error}
          aria-describedby={meta.describedBy}
          maxLength={8000}
          onChange={(event) => form.setText(event.target.value)}
          onKeyDown={(event) => submitAnswerOnKeyDown(event, !form.disabled && form.canAnswer)}
          placeholder={meta.placeholder}
          rows={1}
        />
        <QuestionAnswerFeedback id={question.id} form={form} />
      </div>
    </>
  );
};
