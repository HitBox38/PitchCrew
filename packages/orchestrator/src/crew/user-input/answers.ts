import { ensureQueue, patchQueue, nextOrder } from '../queue/state.ts';
import { deepReviewQuestionRequest } from '../deep-reviews/chat.ts';
import { cancelWaitingDeepReview } from '../deep-reviews/index.ts';
import { originalQuestionTask, questionContinuationAllowed } from './context.ts';
import { answerContent } from './answer-content.ts';
import { isCurrentApplicationQuestion } from '../application-context/answers.ts';
import { randomUUID } from 'node:crypto';
import {
  userAnswerInput,
  type ChatRequest,
  type Run,
  type UserInputRequest,
  type Card,
} from '@pitchcrew/core';
import { assertConfirmedContext, saveApplicationContext } from '@pitchcrew/board';
import { canReadConversation } from '../conversations.ts';
import { requireRole } from '../roles.ts';
import { drainConversationQueue } from '../conversation-queue.ts';
import { cancelUserQuestions } from './lifecycle.ts';
import type { CrewContext } from '../types.ts';

export const answerUserQuestion = (
  context: CrewContext,
  id: string,
  data: unknown,
  actor: 'user' | 'external-mcp' = 'user',
): ChatRequest => {
  const answer = userAnswerInput.parse(data);
  const question = context.board.get<UserInputRequest>('user_input', id);
  if (question.status !== 'pending')
    throw new Error('This question is no longer awaiting an answer.');
  const role = requireRole(context, question.roleId);
  if (
    !canReadConversation(context, role.id, question.sourceThreadId) ||
    !canReadConversation(context, role.id, question.threadId)
  )
    throw new Error('The asking agent no longer participates in this conversation.');
  const original = context.board.get<Run>('run', question.runId);
  if (!questionContinuationAllowed(context, original))
    throw new Error(
      'The originating agent’s capabilities changed. Cancel this question and start a new request.',
    );
  const options = new Set(question.options.map((option) => option.id));
  if (
    new Set(answer.selected).size !== answer.selected.length ||
    answer.selected.some((id) => !options.has(id)) ||
    (!question.multiSelect && answer.selected.length > 1)
  )
    throw new Error('Choose valid options for this question.');
  const content = answerContent(question, answer, actor === 'external-mcp');
  if (question.applicationContextRevision && !question.applicationRequirementId) {
    const current = assertConfirmedContext(context.board.get<Card>('card', question.cardId!));
    if (!isCurrentApplicationQuestion(current, question, original))
      throw new Error('The application form changed. Answer its current questions instead.');
  }
  const application =
    question.applicationRequirementId && question.cardId
      ? assertConfirmedContext(context.board.get<Card>('card', question.cardId))
      : undefined;
  if (
    application &&
    (application.revision !== question.applicationContextRevision ||
      !application.requirements.some(
        (r) => r.id === question.applicationRequirementId && r.personal,
      ))
  )
    throw new Error('The application brief changed. Answer its current requirements instead.');
  const deepRequest = deepReviewQuestionRequest(
    context,
    original,
    question,
    answer.selected,
    answer.text,
  );
  const request: ChatRequest = {
    ...(actor === 'external-mcp' ? { external: true } : {}),
    ...(deepRequest
      ? {
          deepReviewRequest: {
            cardId: deepRequest.cardId,
            resumeId: deepRequest.resumeId,
            preferences: deepRequest.preferences,
          },
        }
      : {}),
    id: randomUUID(),
    threadId: question.sourceThreadId,
    messageId: randomUUID(),
    content: application
      ? 'Continue the isolated application workflow using the saved user answer and current confirmed brief.'
      : `Continue your interrupted task after the user answered your question.\nOriginal request: ${originalQuestionTask(context, original)}\nWork so far and next steps: ${question.continuationNotes || 'Use the saved conversation and current board state.'}\nQuestion: ${question.question}\nAnswer: ${content}`,
    attachments: [],
    createdAt: new Date().toISOString(),
    order:
      Math.min(Date.now(), ...context.board.list<ChatRequest>('chat_request').map((r) => r.order)) -
      1,
    deliveries: [
      { roleId: deepRequest?.reviewerId ?? role.id, status: 'queued', runId: null, error: '' },
    ],
    userInputId: id,
    rootRunId: original.rootRunId ?? original.id,
    mode: original.mode ?? 'chat',
  };
  context.board.db.transaction(() => {
    const message = context.addMessage(
      question.threadId,
      'user',
      role.id,
      content,
      question.cardId,
      null,
      request.messageId,
    );
    if (application) {
      const updated = saveApplicationContext(
        context.board,
        question.cardId!,
        application.sourceRevision,
        application.revision,
        {
          brief: application.brief,
          requirements: application.requirements.map((r) =>
            r.id === question.applicationRequirementId ? { ...r, answer: content } : r,
          ),
          flagged: application.flagged,
          form: application.form,
        },
        'personal-answer',
      );
      const revision = updated.applicationContext!.revision;
      // Only a personal answer changed; the confirmed form questions still mean the same thing.
      if (revision !== application.revision)
        for (const saved of context.board.list<UserInputRequest>('user_input'))
          if (
            saved.status === 'answered' &&
            saved.cardId === question.cardId &&
            !saved.applicationRequirementId &&
            isCurrentApplicationQuestion(
              application,
              saved,
              context.board.get<Run>('run', saved.runId),
            )
          )
            context.board.record(
              'user_input',
              { ...saved, applicationContextRevision: revision },
              'user',
              'Retained form answer after another personal answer',
            );
    }
    context.board.record(
      'message',
      { ...message, userInput: { id, kind: 'answer' } },
      actor,
      'Answered user question',
    );
    if (question.sourceThreadId !== question.threadId)
      context.addMessage(
        question.sourceThreadId,
        'system',
        role.id,
        `User answer to “${question.question}” from conversation ${question.threadId}:\n${content}`,
        question.cardId,
        null,
      );
    context.board.record(
      'user_input',
      {
        ...question,
        status: 'answered',
        answer,
        answeredAt: message.createdAt,
        answerMessageId: message.id,
        continuationRequestId: request.id,
      },
      actor,
      'Saved answer and targeted continuation',
    );
    context.board.record('chat_request', request, actor, 'Queued the asking agent’s continuation');
  })();
  context.publishChat(true);
  const queue = ensureQueue(context, question.sourceThreadId, original.rootRunId ?? original.id);
  patchQueue(context, queue.id, {
    order: nextOrder(context),
    reason: queue.paused ? queue.reason : '',
  });
  void drainConversationQueue(context);
  return request;
};
export const cancelUserQuestion = (context: CrewContext, id: string) => {
  const question = context.board.get<UserInputRequest>('user_input', id);
  if (question.status !== 'pending')
    throw new Error('This question is no longer awaiting an answer.');
  cancelUserQuestions(context, (q) => q.id === id, 'Question cancelled by the user.');
  const origin = context.board.get<Run>('run', question.runId);
  if (origin.deepReviewId) cancelWaitingDeepReview(context, origin.deepReviewId);
  void context.drainTasks();
  void drainConversationQueue(context);
  return context.board.get<UserInputRequest>('user_input', id);
};
