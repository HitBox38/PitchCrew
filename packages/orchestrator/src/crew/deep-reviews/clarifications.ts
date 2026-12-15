import type { ChatMessage, Run, UserInputRequest } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { savedAnswerContent } from '../user-input/answer-content.ts';
/** Only attributed answers to questions from this isolated review, never chat history. */
export const reviewClarifications = (context: CrewContext, reviewId: string) => {
  return context.board
    .list<UserInputRequest>('user_input')
    .filter(
      (q) =>
        q.status === 'answered' &&
        q.answerMessageId &&
        context.board.get<Run>('run', q.runId).deepReviewId === reviewId,
    )
    .slice(-40)
    .map((q) => {
      const message = context.board.get<ChatMessage>('message', q.answerMessageId!);
      const answer = savedAnswerContent(context, q);
      if (
        message.from !== 'user' ||
        message.userInput?.id !== q.id ||
        message.cardId !== q.cardId ||
        message.content !== answer
      )
        throw new Error('Deep-review answer provenance is invalid.');
      return { question: q.question, answer };
    });
};
