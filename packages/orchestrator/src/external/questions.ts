import { fixedRead } from '@pitchcrew/board';
import type { ChatRequest, UserInputRequest } from '@pitchcrew/core';
import { isDeepStrictEqual } from 'node:util';
import { findEntity } from '../crew/queue/queries.ts';
import type { CrewContext } from '../crew/types.ts';
import { answerUserQuestion } from '../crew/user-input/answers.ts';

const pendingInThread = fixedRead(`
  SELECT json FROM entities WHERE kind='user_input' AND json_extract(json,'$.status')='pending'
    AND json_extract(json,'$.threadId')=? ORDER BY rowid
`);
// These answers authorize a Profile edit or supply user-authored application evidence.
const requiresInAppAnswer = (q: UserInputRequest) =>
  !!(
    q.profileEditConfirmation ||
    q.applicationRequirementId ||
    q.applicationContextRevision ||
    q.personalApplicationAnswer
  );

export const pendingExternalQuestions = (context: CrewContext, threadId: string) =>
  (pendingInThread(context.board.db).all(threadId) as { json: string }[])
    .map(({ json }) => JSON.parse(json) as UserInputRequest)
    .filter((q) => !requiresInAppAnswer(q))
    .map(({ id, roleId, question, reason, options, multiSelect }) => ({
      id,
      roleId,
      question,
      reason,
      options,
      multiSelect,
    }));

export const answerExternalQuestion = (
  context: CrewContext,
  {
    conversationId,
    questionId,
    ...answer
  }: {
    conversationId: string;
    questionId: string;
    selected: string[];
    text: string;
  },
) => {
  const question = context.board.get<UserInputRequest>('user_input', questionId);
  if (question.threadId !== conversationId)
    throw new Error('This question belongs to another conversation.');
  if (requiresInAppAnswer(question)) throw new Error('Answer this question in Pitchcrew.');
  // The question ID identifies this one-shot operation even when the acknowledgement is lost.
  const replay =
    question.status === 'answered' &&
    question.continuationRequestId &&
    isDeepStrictEqual(question.answer, answer)
      ? findEntity<ChatRequest>(context, 'chat_request', question.continuationRequestId)
      : undefined;
  const request = replay?.external
    ? replay
    : answerUserQuestion(context, questionId, answer, 'external-mcp');
  return { questionId, requestId: request.id, threadId: request.threadId };
};
