import { randomUUID } from 'node:crypto';
import {
  userQuestionInput,
  formHasQuestion,
  hasAttachableFormQuestions,
  type Card,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import { assertConfirmedContext } from '@pitchcrew/board';
import { canReadConversation, conversations, relatedConversation } from '../conversations.ts';
import type { CrewContext, RunCapability } from '../types.ts';

export const askUser = (
  context: CrewContext,
  capability: RunCapability,
  data: unknown,
  effect: (action: () => void) => void = (action) => action(),
) => {
  const input = userQuestionInput.parse(data);
  const run = context.board.get<Run>('run', capability.runId);
  if (run.status !== 'running') throw new Error('This execution is no longer active.');
  let applicationContextRevision: string | undefined;
  if (input.applicationRequirementId) {
    if (!run.cardId || !['application-draft', 'application-review'].includes(run.purpose ?? ''))
      throw new Error('Application answers require an isolated application run.');
    const job = assertConfirmedContext(context.board.get<Card>('card', run.cardId));
    const requirement = job.requirements.find(
      (r) => r.id === input.applicationRequirementId && r.personal,
    );
    if (!requirement || job.revision !== run.contextRevision)
      throw new Error('The application requirement changed.');
    applicationContextRevision = job.revision;
    input.question = requirement.question;
  }
  if (
    !input.applicationRequirementId &&
    run.cardId &&
    ['application-draft', 'application-review'].includes(run.purpose ?? '')
  ) {
    const job = assertConfirmedContext(context.board.get<Card>('card', run.cardId));
    if (job.revision !== run.contextRevision)
      throw new Error('The application requirement changed.');
    if (formHasQuestion(job.form, input.question)) applicationContextRevision = job.revision;
    else if (!hasAttachableFormQuestions(job)) applicationContextRevision = job.revision;
    // Ordinary isolated continuations cannot recover paraphrased answers when the brief
    // already has form questions to attach them to.
    else if (!run.deepReviewId)
      throw new Error(
        'Use applicationRequirementId for a confirmed personal requirement, or use the exact unique assessed form field label as question. If the prompt appears only on the page or in an annotation, ask the user to add it under Brief and requirements, select “Needs my personal answer” and confirm the brief. No question was saved.',
      );
  }
  if (context.board.list<UserInputRequest>('user_input').some((q) => q.runId === run.id))
    throw new Error('This turn already asked a question. Finish the turn and wait for its answer.');
  const sourceThreadId = run.threadId ?? run.roleId;
  if (!canReadConversation(context, run.roleId, sourceThreadId))
    throw new Error('Conversation access was removed.');
  const items = conversations(context);
  let target = items.find((item) => item.id === sourceThreadId);
  const visited = new Set<string>();
  while (target?.kind === 'agent_dm' && target.parentId && !visited.has(target.id)) {
    visited.add(target.id);
    target = items.find((item) => item.id === target!.parentId);
  }
  if (
    !target ||
    ['history', 'agent_dm'].includes(target.kind) ||
    !target.participants.includes(run.roleId) ||
    target.cardId !== run.cardId
  )
    target = relatedConversation(
      context,
      'application',
      run.cardId ?? run.id,
      run.roleId,
      run.cardId,
      'Questions for you',
    );
  const question: UserInputRequest = {
    ...input,
    ...(applicationContextRevision ? { applicationContextRevision } : {}),
    id: randomUUID(),
    threadId: target.id,
    sourceThreadId,
    roleId: run.roleId,
    runId: run.id,
    messageId: randomUUID(),
    cardId: run.cardId,
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
  context.board.db.transaction(() => {
    context.board.record('user_input', question, run.roleId, 'Asked the user a question');
    const message = context.addMessage(
      target.id,
      run.roleId,
      'user',
      input.question,
      run.cardId,
      run.id,
      question.messageId,
      'attention',
      undefined,
      undefined,
      false,
    );
    context.board.record(
      'message',
      { ...message, userInput: { id: question.id, kind: 'question' } },
      run.roleId,
      'Linked the user question',
    );
  })();
  effect(() => context.publishChat(true));
  // Give the MCP response time to flush, then end execution even if the CLI keeps working.
  effect(() => {
    const controller = context.controllers.get(run.id);
    const timer = setTimeout(() => {
      if (controller && context.controllers.get(run.id) === controller) controller.abort();
    }, 250);
    timer.unref();
  });
  return {
    question,
    instruction:
      'Your question is saved. End this turn now. Pitchcrew will continue your task when the user answers.',
  };
};
