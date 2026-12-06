import { Link } from '@tanstack/react-router';
import type { Snapshot, UserInputRequest } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { questionPreview } from '@/lib/question-preview.ts';
import { questionContinuationState, questionRoleName, questionStatusLabels } from '../helpers.ts';
import { useQuestionDock } from '../QuestionDockProvider.tsx';
import { QuestionPrompt } from './QuestionPrompt.tsx';

const beads = { pending: 'waiting', answered: 'completed', cancelled: 'cancelled' } as const;

const DockedQuestionRecord = ({
  question,
  data,
  onAnswer,
}: {
  question: UserInputRequest;
  data: Snapshot;
  onAnswer: (id: string) => void;
}) => {
  const preview = questionPreview(question);
  return (
    <div className="user-question-record">
      <StatusBead status="waiting" />
      <p title={preview}>
        <strong>{questionRoleName(data, question.roleId)} asked:</strong> {preview}
      </p>
      <Button variant="ghost" size="sm" onClick={() => onAnswer(question.id)}>
        Answer question
      </Button>
    </div>
  );
};

export const QuestionMessage = ({
  question,
  data,
  onAnswer,
}: {
  question: UserInputRequest;
  data: Snapshot;
  onAnswer: (id: string) => void;
}) => {
  const dock = useQuestionDock(question.id);
  const isPending = question.status === 'pending';
  if (isPending && dock.open) return null;
  if (isPending && dock.present)
    return <DockedQuestionRecord question={question} data={data} onAnswer={onAnswer} />;
  const { stoppedStatus, otherThreadId } = questionContinuationState(question, data);
  return (
    <div className="user-question-message" data-status={question.status}>
      <span className="user-question-status">
        <StatusBead status={beads[question.status]} />
        {questionStatusLabels[question.status]}
      </span>
      <QuestionPrompt question={question} />
      {isPending ? (
        <Button
          variant="outline"
          size="sm"
          className="button small"
          onClick={() => onAnswer(question.id)}
        >
          Answer question
        </Button>
      ) : null}
      {question.status === 'cancelled' ? <small>{question.cancellationReason}</small> : null}
      {stoppedStatus ? (
        <small className="user-question-resume">
          <StatusBead status={stoppedStatus} />
          Your answer is saved. Resume this agent’s continuation from the queue.
        </small>
      ) : null}
      {otherThreadId ? (
        <Button
          variant="outline"
          size="sm"
          className="button small"
          render={<Link to="/chat/$thread" params={{ thread: otherThreadId }} />}
        >
          View continuation
        </Button>
      ) : null}
    </div>
  );
};
