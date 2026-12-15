import type { ChatRequest, UserInputRequest } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { findEntity } from '../queue/queries.ts';

export const answerContent = (
  question: UserInputRequest,
  answer: NonNullable<UserInputRequest['answer']>,
  external = false,
) => {
  const labels = new Map(question.options.map((option) => [option.id, option.label]));
  const content = [...answer.selected.map((id) => labels.get(id)), answer.text]
    .filter(Boolean)
    .join('\n');
  return external ? `[External MCP agent]\n${content}` : content;
};

/** Isolated workflows verify the transcript against the saved choices, text and origin. */
export const savedAnswerContent = (context: CrewContext, question: UserInputRequest) => {
  const request = findEntity<ChatRequest>(context, 'chat_request', question.continuationRequestId);
  return answerContent(question, question.answer!, request?.external);
};
