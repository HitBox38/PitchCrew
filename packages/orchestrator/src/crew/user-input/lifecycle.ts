import { deliveryLifecycle } from '@pitchcrew/core';
import type { AgentTask, ChatRequest, DeepReview, Run, UserInputRequest } from '@pitchcrew/core';
import { fixedRead, runHeaders } from '@pitchcrew/board';
import type { CrewContext } from '../types.ts';

export const questionForRun = (context: CrewContext, runId: string) => {
  return context.board.list<UserInputRequest>('user_input').find((q) => q.runId === runId);
};
const pendingQuestion = fixedRead(
  `SELECT 1 FROM entities WHERE kind='user_input' AND json_extract(json,'$.status')='pending'
   AND json_extract(json,'$.sourceThreadId')=? AND json_extract(json,'$.roleId')=? LIMIT 1`,
);
export const waitingOnUser = (context: CrewContext, threadId: string, roleId: string) => {
  return !!pendingQuestion(context.board.db).get(threadId, roleId);
};
export const endQuestionTurn = (
  context: CrewContext,
  run: Run,
  effect: (action: () => void) => void = (action) => action(),
): boolean => {
  const question = questionForRun(context, run.id);
  if (!question) return false;
  effect(() => context.streamingMessages.delete(run.id));
  const cancelled = question.status === 'cancelled';
  context.board.record(
    'run',
    {
      ...context.board.get<Run>('run', run.id),
      status: cancelled ? 'cancelled' : 'waiting',
      message: cancelled ? 'Question cancelled.' : 'Waiting for your answer',
      finishedAt: new Date().toISOString(),
    },
    run.roleId,
    cancelled ? 'Cancelled user question' : 'Waiting for user input',
  );
  effect(() => context.publishChat(true));
  return true;
};
export const finishUserContinuation = (context: CrewContext, run: Run): void => {
  const finished = context.board.get<Run>('run', run.id);
  if (finished.status !== 'completed' || !run.requestId) return;
  const question = context.board
    .list<UserInputRequest>('user_input')
    .find((q) => q.status === 'answered' && q.continuationRequestId === run.requestId);
  if (!question) return;
  const original = context.board.get<Run>('run', question.runId);
  if (original.status !== 'waiting') return;
  const completed: Run = {
    ...original,
    status: 'completed',
    message: 'Continued after your answer',
    finishedAt: finished.finishedAt,
  };
  context.board.record('run', completed, original.roleId, 'Completed question continuation');
  settleOrigin(context, completed, 'completed');
  // Multiple questions can form a chain; release dependent work only after the last continuation.
  finishUserContinuation(context, completed);
  context.publishChat(true);
};
const settleOrigin = (context: CrewContext, run: Run, status: 'completed' | 'cancelled') => {
  if (run.requestId) {
    const request = context.board.get<ChatRequest>('chat_request', run.requestId);
    const delivery = request.deliveries.find((d) => d.roleId === run.roleId);
    if (delivery && ['waiting', 'running', 'paused'].includes(delivery.status)) {
      delivery.status = status;
      context.board.record('chat_request', request, 'system', 'Settled waiting delivery');
    }
  }
  if (run.taskId) {
    const task = context.board.get<AgentTask>('task', run.taskId);
    context.board.record(
      'task',
      { ...task, status, error: status === 'cancelled' ? run.message : '' },
      'system',
      'Settled waiting crew task',
    );
  }
};
export const cancelUserQuestions = (
  context: CrewContext,
  /** `header` reads a question's run without its configuration or activity. */
  matches: (
    q: UserInputRequest,
    header: (runId: string) => Omit<Run, 'configuration' | 'activity'>,
  ) => boolean,
  reason: string,
  effect: (action: () => void) => void = (action) => action(),
  actor: 'user' | 'system' = 'user',
): void => {
  const questions = context.board.list<UserInputRequest>('user_input');
  // Matching and the closure below read runs for every question; read each run's header once
  // instead of parsing its configuration snapshot per question. `get` reports a missing run.
  const headers = runHeaders(
    context.board,
    questions.map((q) => q.runId),
  );
  const header = (id: string) => headers.get(id) ?? context.board.get<Run>('run', id);
  const selected = new Set(questions.filter((q) => matches(q, header)).map((q) => q.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const child of questions.filter((q) => selected.has(q.id))) {
      for (const descendant of questions) {
        const descendantRun = header(descendant.runId);
        if (
          child.continuationRequestId &&
          descendantRun.requestId === child.continuationRequestId &&
          !selected.has(descendant.id)
        ) {
          selected.add(descendant.id);
          changed = true;
        }
      }
      const origin = header(child.runId);
      const parent = questions.find(
        (q) => q.continuationRequestId === origin.requestId && origin.requestId,
      );
      if (parent && !selected.has(parent.id)) {
        selected.add(parent.id);
        changed = true;
      }
    }
  }
  const cancelledAt = new Date().toISOString();
  for (const q of questions) {
    if (!selected.has(q.id) || q.status === 'cancelled') continue;
    // Read fresh: earlier iterations may have cancelled this run.
    const run = context.board.get<Run>('run', q.runId);
    if (q.status === 'answered' && run.status === 'completed') continue;
    context.board.record(
      'user_input',
      { ...q, status: 'cancelled', cancellationReason: reason },
      actor,
      reason,
    );
    effect(() => context.controllers.get(run.id)?.abort());
    if (run.deepReviewId) {
      const report = context.board.get<DeepReview>('deep_review', run.deepReviewId);
      if (report.status === 'waiting') {
        context.board.record(
          'deep_review',
          {
            ...report,
            status: 'cancelled',
            summary: reason,
            finishedAt: cancelledAt,
            updatedAt: cancelledAt,
          },
          actor,
          reason,
        );
        const parent = context.board.get<Run>('run', report.runId);
        context.board.record(
          'run',
          { ...parent, status: 'cancelled', message: reason, finishedAt: cancelledAt },
          actor,
          reason,
        );
      }
    }

    if (q.continuationRequestId) {
      const request = context.board.get<ChatRequest>('chat_request', q.continuationRequestId);
      for (const delivery of request.deliveries) {
        if (delivery.runId) effect(() => context.controllers.get(delivery.runId!)?.abort());
        if (!deliveryLifecycle.is('done', delivery.status)) delivery.status = 'cancelled';
      }
      context.board.record('chat_request', request, actor, reason);
    }
    if (run.status === 'waiting') {
      const cancelled: Run = {
        ...run,
        status: 'cancelled',
        message: reason,
        finishedAt: cancelledAt,
      };
      context.board.record('run', cancelled, actor, reason);
      settleOrigin(context, cancelled, 'cancelled');
    }
  }
  effect(() => context.publishChat(true));
};
