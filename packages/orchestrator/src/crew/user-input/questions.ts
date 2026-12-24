import { randomUUID } from 'node:crypto';
import {
  applicationUserQuestionInput,
  bindsFormQuestion,
  hasAttachableFormQuestions,
  type Card,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import { assertConfirmedContext } from '@pitchcrew/board';
import { canReadConversation, conversations, relatedConversation } from '../conversations.ts';
import { asksForExportApprovalId } from './export-approval.ts';
import type { CrewContext, RunCapability } from '../types.ts';

export const askUser = (
  context: CrewContext,
  capability: RunCapability,
  data: unknown,
  effect: (action: () => void) => void = (action) => action(),
  profileEditConfirmation?: UserInputRequest['profileEditConfirmation'],
) => {
  const input = applicationUserQuestionInput.parse(data);
  const run = context.board.get<Run>('run', capability.runId);
  if (run.status !== 'running') throw new Error('This execution is no longer active.');
  if (
    run.roleId === 'submitter' &&
    run.cardId &&
    run.mode === 'chat' &&
    asksForExportApprovalId({ ...input, profileEditConfirmation })
  )
    throw new Error(
      'Read currentExportApproval with pitchcrew_get_card. Use its ID for the matching packet. If it is null, direct the user to review the packet in Pitchcrew. Final submission uses the separate browser approval. No question was saved.',
    );
  const packetRun = run.purpose === 'application-draft' || run.purpose === 'application-review';
  if (
    (input.applicationRequirementId || input.personalApplicationAnswer) &&
    (!run.cardId || !packetRun)
  )
    throw new Error('Application answers require an isolated application run.');
  if (input.personalApplicationAnswer && (run.deepReviewId || input.applicationRequirementId))
    throw new Error(
      'Use personalApplicationAnswer only in ordinary isolated drafting or review without a requirement ID.',
    );
  let applicationContextRevision: string | undefined;
  if (run.cardId && packetRun) {
    const job = assertConfirmedContext(context.board.get<Card>('card', run.cardId));
    if (job.revision !== run.contextRevision)
      throw new Error('The application requirement changed.');
    if (input.applicationRequirementId) {
      const requirement = job.requirements.find((r) => r.id === input.applicationRequirementId);
      if (!requirement) throw new Error('The application requirement changed.');
      if (!requirement.personal)
        throw new Error(
          'That requirement is not marked as needing a personal answer. Ask the user to select “Needs my personal answer” on the confirmed brief, then confirm it again. No question was saved.',
        );
      input.question = requirement.question;
      applicationContextRevision = job.revision;
    } else if (!input.personalApplicationAnswer && bindsFormQuestion(job, input.question)) {
      applicationContextRevision = job.revision;
    } else if (!run.deepReviewId) {
      // An employer's label must stay bound to the form, never saved as an agent-written question.
      if (hasAttachableFormQuestions(job) || bindsFormQuestion(job, input.question))
        throw new Error(
          'Use applicationRequirementId for a confirmed personal requirement, or use the exact label of one assessed form question without personalApplicationAnswer. If the prompt appears only on the page or in an annotation, ask the user to open Brief and requirements on the job’s Application tab, choose Edit brief, add the prompt, select “Needs my personal answer” and confirm the brief. No question was saved.',
        );
      if (!input.personalApplicationAnswer)
        throw new Error(
          'Use personalApplicationAnswer: true for a missing personal fact needed in the application.',
        );
      applicationContextRevision = job.revision;
    }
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
    ...(profileEditConfirmation ? { profileEditConfirmation } : {}),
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
