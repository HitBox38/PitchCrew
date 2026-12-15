import { preparesDraftBrief, workflowContextProblem } from './workflow-context.ts';
import { assertReviewedContext, digestPacket } from '@pitchcrew/board';
import type { Approval } from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { assertConfirmedContext, assertExtractedContext } from '@pitchcrew/board';
import { readProfile } from '@pitchcrew/packet';
import { assertProfileReady } from '../../profile-sources/mutation.ts';
import {
  deepReviewOptionsSchema,
  boardActionLabels,
  cardLifecycle,
  isRetiredRuntime,
  retiredRuntimeMessage,
  verifySubmissionHoldReason,
  workflowSeat,
  type Card,
  type ChatRequest,
  type Conversation,
  type Role,
  type WorkQueue,
} from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { assertApplicationRuntime } from '../application-context/runtime.ts';
import { relatedConversation } from '../conversations.ts';
import { findEntity } from './queries.ts';
import {
  ensureQueue,
  nextRequestOrder,
  queueRequests,
  queueWaiting,
  saveRequest,
} from './state.ts';
import { workflowStateSkip } from '../workflow-state.ts';
export const queueBoardAction = (
  context: CrewContext,
  data: unknown,
  onReused?: () => void,
): ChatRequest => {
  const request = enqueueBoardAction(context, data, undefined, onReused);
  // The request is committed; the response goes out before the drain's launch work runs.
  setImmediate(() => void context.drainConversationQueue());
  return request;
};

const selectScout = (context: CrewContext, scouts: Role[]) => {
  const maintenance = context.runtimeMaintenance;
  const eligible = scouts.filter((scout) => {
    const runtime = context.runtimes.find((entry) => entry.id === scout.runtime);
    return (
      runtime?.applicationIsolation &&
      (runtime.available || runtime.checking || maintenance.isUpdating(scout.runtime))
    );
  });
  const withinQuota = eligible.filter((scout) => !maintenance.limit(scout.runtime));
  // Prefer a Scout that can start now. The queue can wait for a check, update or sign-in.
  const scout = withinQuota.find((candidate) => !maintenance.held(candidate)) ?? withinQuota[0];
  if (scout) return scout;
  throw new Error(
    maintenance.limit((eligible[0] ?? scouts[0]).runtime)?.detail ??
      'Choose an enabled Scout with an available runtime that supports isolated application work.',
  );
};

export const enqueueBoardAction = (
  context: CrewContext,
  data: unknown,
  external?: true,
  onReused?: () => void,
): ChatRequest => {
  const input = queueBoardInput.parse(data);
  const card = context.board.get<Card>('card', input.cardId);
  const seat = ['fit', 'reevaluate'].includes(input.action)
    ? 'scout'
    : input.action === 'draft'
      ? 'writer'
      : 'reviewer';
  const candidates = context.board
    .list<Role>('role')
    .filter(
      (r) =>
        !r.retiredAt &&
        r.enabled &&
        (workflowSeat(r) === seat || (input.action === 'draft' && r.id === input.roleId)) &&
        (!input.roleId || r.id === input.roleId),
    );
  const first = candidates[0];
  if (!first) throw new Error(`Enable an agent in the ${seat} seat in Crew.`);
  const skip = input.action === 'review' ? workflowStateSkip(first, card) : undefined;
  if (skip) throw new Error(skip);
  const existing = queueRequests(context, `job:${card.id}`).find(
    (r) => r.boardAction === input.action,
  );
  if (existing && !input.repeat) {
    onReused?.();
    return existing;
  }
  const role = seat === 'scout' ? selectScout(context, candidates) : first;
  const thread = relatedConversation(
    context,
    'application',
    card.id,
    role.id,
    card.id,
    `${card.company}: Application work`,
  );
  ensureQueue(context, thread.id);
  const request: ChatRequest = {
    ...(external ? { external } : {}),
    id: randomUUID(),
    threadId: thread.id,
    messageId: randomUUID(),
    content: boardActionLabels[input.action],
    attachments: [],
    boardAction: input.action,
    deepReviewOptions: input.deepReviewOptions,
    mode: 'workflow',
    createdAt: new Date().toISOString(),
    order: nextRequestOrder(context, 'queue'),
    deliveries: [{ roleId: role.id, status: 'queued', runId: null, error: '' }],
  };
  context.board.db.transaction(() => {
    context.addMessage(
      thread.id,
      'user',
      role.id,
      external ? `[External MCP agent]\n${request.content}` : request.content,
      card.id,
      null,
      request.messageId,
    );
    saveRequest(context, request);
  })();
  return request;
};
// Admission and the drain share every synchronous prerequisite. Only board actions
// that still need a Profile file read return undefined instead of a final verdict.
export const requestPreflight = (
  context: CrewContext,
  request: ChatRequest,
  thread: Conversation,
  queue: WorkQueue,
): string | undefined => {
  if (queue.paused) return queue.reason || 'Queue paused.';
  if (queueWaiting(context, queue.id)) return 'Waiting for your answer.';
  const card =
    request.boardAction || request.mode === 'workflow'
      ? findEntity<Card>(context, 'card', thread.cardId ?? undefined)
      : undefined;
  let preparingBrief = false;
  for (const delivery of request.deliveries.filter((d) => d.status === 'queued')) {
    const role = findEntity<Role>(context, 'role', delivery.roleId);
    if (!role || role.retiredAt || !role.enabled) return 'Enable the assigned agent in Crew.';
    const config =
      request.boardAction || request.routine
        ? role
        : { ...role, ...thread.configurations[role.id] };
    // Saved health is for display only; nothing starts before the runtime has been checked.
    if (isRetiredRuntime(config.runtime)) return retiredRuntimeMessage(config.runtime);
    const runtime = context.runtimes.find((r) => r.id === config.runtime);
    if (context.runtimesPending || runtime?.checking) return 'Checking runtimes…';
    if (!runtime?.available)
      return context.runtimeMaintenance.isUpdating(config.runtime)
        ? 'Waiting for the runtime update to finish.'
        : 'Install the assigned runtime in Settings.';
    const prepare = card && preparesDraftBrief(request, role, card);
    preparingBrief ||= !!prepare;
    if (request.boardAction || prepare) {
      try {
        assertApplicationRuntime(role, context.runtimes);
      } catch (error) {
        return error instanceof Error ? error.message : 'Choose an isolated application runtime.';
      }
    }
    if (request.mode === 'workflow' && !request.boardAction && card && !prepare) {
      const problem = workflowContextProblem(role, card, context.runtimes);
      if (problem) return problem;
    }
    if (context.configuring.has(role.id)) return 'Agent settings are being updated.';
    if (context.runtimeMaintenance.held(config))
      return (
        context.runtimeMaintenance.limit(config.runtime)?.detail ??
        'Waiting for runtime authentication or maintenance.'
      );
  }
  if (request.submissionApprovalId) {
    try {
      const approval = context.board.get<Approval>('approval', request.submissionApprovalId);
      const card = context.board.get<Card>('card', approval.cardId);
      if (
        approval.status !== 'consumed' ||
        !approval.exportDirectory ||
        !card.packet ||
        card.state !== 'awaiting_approval' ||
        digestPacket(card.id, card.packet) !== approval.digest ||
        assertReviewedContext(card).revision !== approval.contextRevision
      )
        return 'The packet changed. Review and approve the current application.';
      if (card.submissionAttempts?.some((attempt) => attempt.status === 'uncertain'))
        return verifySubmissionHoldReason;
      const role = context.board.get<Role>('role', request.deliveries[0]!.roleId);
      if (
        !role.capabilities?.computerUse ||
        !role.capabilities?.assessForms ||
        !role.capabilities?.recordSubmissions
      )
        return 'Restore this agent’s browser, form assessment and receipt tools in Crew.';
    } catch (error) {
      return error instanceof Error ? error.message : 'The submission context is unavailable.';
    }
  }
  if (!request.boardAction || preparingBrief) return '';
  if (!card || card.deletedAt) return 'This job was deleted.';
  const action = request.boardAction;
  if (action === 'reevaluate' && !card.packet) return 'Draft a packet before reevaluating.';
  if (action === 'fit' && card.state !== 'lead') return 'Evaluate fit needs a job in Leads.';
  if (action === 'draft' && !cardLifecycle.is('draftable', card.state))
    return 'Shortlist this job or request changes before drafting.';
  if (action === 'review' && !card.packet) return 'Needs a draft before review.';
  if (action === 'review' && workflowStateSkip({ id: 'reviewer', workflow: 'reviewer' }, card))
    return '';
  if (action === 'review' && !cardLifecycle.is('reviewable', card.state))
    return 'Draft this application before reviewing.';
  if (action === 'deep-review' && !cardLifecycle.is('deepReviewable', card.state))
    return 'Shortlist this job before deep review.';
  try {
    if (action === 'fit' || action === 'reevaluate') assertExtractedContext(card);
    else assertConfirmedContext(card);
  } catch (error) {
    return error instanceof Error ? error.message : 'Confirm the job brief.';
  }
  if (context.profileWriting) return 'Wait for the Profile update to finish.';
  return undefined;
};

export const requestProblem = async (
  context: CrewContext,
  request: ChatRequest,
): Promise<string> => {
  const thread = findEntity<Conversation>(context, 'conversation', request.threadId);
  if (!thread || thread.deletedAt != null) return 'This conversation was deleted.';
  const queue = ensureQueue(context, thread.id, request.rootRunId);
  const problem = requestPreflight(context, request, thread, queue);
  if (problem !== undefined) return problem;
  try {
    assertProfileReady(context);
    if (!(await readProfile(context.directory)).length)
      return 'Add your Profile notes before starting the crew.';
  } catch (error) {
    return error instanceof Error ? error.message : 'Check your Profile notes.';
  }
  return '';
};

const queueBoardInput = z.object({
  cardId: z.uuid(),
  action: z.enum(['fit', 'draft', 'review', 'deep-review', 'reevaluate']),
  roleId: z.string().optional(),
  repeat: z.boolean().default(false),
  deepReviewOptions: deepReviewOptionsSchema.optional(),
});
