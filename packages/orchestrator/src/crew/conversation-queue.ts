import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import { extractApplicationContext } from './application-context/extraction.ts';
import { briefDecision, isBriefAuthorization } from './application-context/decision.ts';
import { preparesDraftBrief } from './queue/workflow-context.ts';
import {
  isExternalRewritePart,
  newerPacketReason,
  newerPacketSaved,
} from './queue/packet-version.ts';
import { queueMayStart } from './queue/dispatch.ts';
import { reportDrainFailure } from './queue/drain-failure.ts';
import { observeBoardDispatch } from '../telemetry/funnel.ts';
import { findEntity, queuedChatRequests } from './queue/queries.ts';
import { submitChatOnce } from './chat-submissions.ts';
import { pendingProfileEdit } from './user-input/profile-edit.ts';
import { pauseForUnfinishedHead, resumeHeadRequest } from './queue/recovery.ts';
import { QueueBusyError, launchProblem } from './queue/admission.ts';
import {
  StaleWorkflowError,
  queuedWorkflowStateSkip,
  workflowStateSkip,
  writerAwaitsReview,
} from './workflow-state.ts';
import {
  ensureQueue,
  patchQueue,
  nextOrder,
  nextRequestOrder,
  laneId,
  queueRequests,
  saveRequest,
} from './queue/state.ts';
import { requestProblem } from './queue/requests.ts';
import { moveQueueRequest } from './queue/commands.ts';
import { RuntimeHeldError } from '../runtime-maintenance/availability.ts';
import { messageRecipients, resolveChatReferences } from './chat-references.ts';
import { deliveryLifecycle, chatReferenceInput } from '@pitchcrew/core';
import { failReviewContinuation } from './deep-reviews/state.ts';
import { startDeepReview } from './deep-reviews/index.ts';
import { isDeepReviewRequest, queueDeepReviewChat } from './deep-reviews/chat.ts';
import { questionContinuationAllowed } from './user-input/context.ts';
import { cancelUserQuestions, waitingOnUser } from './user-input/lifecycle.ts';
import { reconcileExportApprovalQuestions } from './user-input/export-approval.ts';
import { randomUUID } from 'node:crypto';
import {
  chatInput,
  isRetiredRuntime,
  workflowSeat,
  type Card,
  type ChatRequest,
  type Run,
  type ChatMessage,
  type Conversation,
  type Role,
} from '@pitchcrew/core';
import { z } from 'zod';
import { saveAttachments, removeAttachments } from './attachments/storage.ts';
import { conversation, canReadConversation } from './conversations.ts';
import { startRound } from './start-delegation-round.ts';
import { stopConversationWork } from './queue/stop.ts';
import { userDelegationInput } from '@pitchcrew/core';
import type { CrewContext } from './types.ts';
export { saveRequest, stopConversationWork };
export { finishDelivery } from './queue/deliveries.ts';

const prepareInterrupt = (context: CrewContext, id: string, effects: (() => void)[]) => {
  stopConversationWork(context, id, undefined, undefined, (effect) => effects.push(effect));
  const queue = ensureQueue(context, id);
  patchQueue(context, queue.id, { paused: false, pauseKind: undefined, reason: '' });
  for (const pending of queueRequests(context, queue.id)) {
    for (const entry of pending.deliveries)
      if (entry.status === 'paused') entry.status = entry.runId ? 'cancelled' : 'queued';
    saveRequest(context, pending, false);
  }
};

export const publishAccepted = (context: CrewContext, effects: (() => void)[] = []) => {
  // Durable acceptance survives failed observers; remaining aborts and dispatch still run.
  for (const effect of [...effects, () => context.publishChat(true)]) {
    try {
      effect();
    } catch {
      /* Live observers recover from the next authoritative snapshot. */
    }
  }
  void drainConversationQueue(context);
};

/**
 * What a send reads from its conversation. Activity fields (`updatedAt`, `archived`) change with
 * every saved message, so comparing the whole record rejected sends that nothing had invalidated.
 */
const sendIdentity = (item: Conversation): string =>
  JSON.stringify([item.kind, item.participants, item.leadId, item.cardId, item.configurations]);
/**
 * Queues a message. `origin.external` marks a message from an external MCP app; it is a caller
 * argument, never read from the sent data, so the user's own sends cannot set or clear it.
 */
export const sendConversation = async (
  context: CrewContext,
  id: string,
  data: unknown,
  origin: { external?: boolean; onReused?: () => void } = {},
): Promise<ChatRequest> => {
  const input = chatInput.parse(data);
  const { intent } = z
    .object({ intent: z.enum(['queue', 'interrupt']).default('queue') })
    .parse(data);
  const { clientRequestId } = input;
  const payload = {
    content: input.content,
    references: input.references ?? [],
    attachments: input.attachments,
  };
  return submitChatOnce(
    context,
    id,
    clientRequestId,
    { ...payload, intent },
    (submission) =>
      sendConversationPrepared(context, id, input, intent, submission, origin.external === true),
    origin.onReused,
  );
};
const sendConversationPrepared = async (
  context: CrewContext,
  id: string,
  input: z.infer<typeof chatInput>,
  intent: 'queue' | 'interrupt',
  submission?: ChatRequest['submission'],
  external = false,
): Promise<ChatRequest> => {
  const item = conversation(context, id);
  if (item.kind === 'history' || item.kind === 'agent_dm')
    throw new Error('This conversation is read-only.');
  if (!external && isBriefAuthorization(input.content)) {
    const card = findEntity<Card>(context, 'card', item.cardId ?? undefined);
    if (!card || briefDecision(card)?.authorizationMessage !== input.content)
      throw new Error(
        'Open a chat for this job and review its current brief before authorizing it.',
      );
    if (input.attachments.length || input.references?.length)
      throw new Error('Send the brief authorization on its own.');
    const messageId = randomUUID();
    const request: ChatRequest = {
      ...(submission ? { submission } : {}),
      id: messageId,
      threadId: id,
      messageId,
      content: input.content,
      attachments: [],
      createdAt: new Date().toISOString(),
      order: nextRequestOrder(context, 'queue'),
      deliveries: [],
    };
    // The shared ID makes the user-session receipt verifiable without searching chat history.
    context.board.db.transaction(() => {
      context.addMessage(
        id,
        'user',
        'crew',
        input.content,
        card.id,
        null,
        messageId,
        undefined,
        undefined,
        undefined,
        false,
      );
      context.board.record(
        'chat_request',
        request,
        'user',
        'Authorized external brief confirmation',
      );
    })();
    context.publishChat(true);
    return request;
  }
  const references = resolveChatReferences(
    context,
    item,
    input.content,
    input.references,
    external,
  );
  const targets = messageRecipients(input.content, item, external);
  if (!targets.length) throw new Error('Mention an agent participating in this conversation.');
  const eligible = targets.filter((id) => {
    const role = context.board.get<Role>('role', id);
    const config = { ...role, ...item.configurations[id] };
    return (
      role.enabled &&
      !role.retiredAt &&
      // A runtime still being checked after startup accepts messages; the queue holds them.
      context.runtimes.some(
        (runtime) => runtime.id === config.runtime && (runtime.available || runtime.checking),
      )
    );
  });
  if (!eligible.length)
    throw new Error('No requested participant is enabled with an available runtime.');
  await Promise.all(
    eligible.map((roleId) => {
      const role = context.board.get<Role>('role', roleId);
      return context.runtimeMaintenance.refreshOnRetry({ ...role, ...item.configurations[roleId] });
    }),
  );
  const files = await saveAttachments(context.directory, input.attachments);
  let committed = false;
  try {
    if (sendIdentity(conversation(context, id)) !== sendIdentity(item))
      throw new Error('The conversation changed. Try sending again.');
    // External messages always take the ordinary queue below, which marks their request.
    if (!external && isDeepReviewRequest(input.content)) {
      const effects: (() => void)[] = [];
      const request = context.board.db.transaction(() => {
        if (intent === 'interrupt') prepareInterrupt(context, id, effects);
        return queueDeepReviewChat(
          context,
          item,
          input.content,
          files,
          references,
          submission,
          (effect) => effects.push(effect),
          nextRequestOrder(context, intent),
        );
      })();
      committed = true;
      publishAccepted(context, effects);
      return request;
    }
    const request: ChatRequest = {
      ...(submission ? { submission } : {}),
      ...(external ? { external: true } : {}),
      ...(!external && input.allowNextStep && item.cardId ? { allowNextStep: true } : {}),
      id: randomUUID(),
      threadId: id,
      messageId: randomUUID(),
      content: input.content,
      references,
      attachments: files,
      createdAt: new Date().toISOString(),
      order: nextRequestOrder(context, intent),
      deliveries: eligible.map((roleId) => ({ roleId, status: 'queued', runId: null, error: '' })),
    };
    const effects: (() => void)[] = [];
    context.board.db.transaction(() => {
      if (intent === 'interrupt') prepareInterrupt(context, id, effects);
      context.addMessage(
        id,
        'user',
        item.kind === 'group' || item.kind === 'application' ? 'crew' : eligible[0]!,
        input.content,
        item.cardId,
        null,
        request.messageId,
        undefined,
        files,
        references,
        false,
      );
      saveRequest(context, request, false);
    })();
    committed = true;
    publishAccepted(context, effects);
    return request;
  } catch (error) {
    if (!committed) await removeAttachments(context.directory, files);
    throw error;
  }
};
const openConversation = (context: CrewContext, id: string): Conversation | undefined => {
  const item = findEntity<Conversation>(context, 'conversation', id);
  return item?.deletedAt == null ? item : undefined;
};

export const drainConversationQueue = async (context: CrewContext): Promise<void> => {
  if (context.closing || context.initializing || context.runtimesPending || context.profileWriting)
    return;
  if (draining.has(context)) {
    drainAgain.add(context);
    return;
  }
  draining.add(context);
  try {
    let queuedRequests = queuedChatRequests(context);
    if (reconcileExportApprovalQuestions(context, queuedRequests)) {
      context.publishChat(true);
      queuedRequests = queuedChatRequests(context);
    }
    // Resolve each lane once, in request insertion order, which also creates missing lanes in it.
    const lanes = new Map(
      queuedRequests
        .filter((request) => openConversation(context, request.threadId))
        .map((request) => [
          request,
          ensureQueue(context, request.threadId, request.rootRunId).order,
        ]),
    );
    for (const request of [...lanes.keys()].sort(
      (a, b) => lanes.get(a)! - lanes.get(b)! || a.order - b.order,
    )) {
      if (context.closing) break;
      for (const queued of request.deliveries.filter((delivery) => delivery.status === 'queued')) {
        // Another turn may delete a later queued conversation while setup awaits.
        const item = openConversation(context, request.threadId);
        if (!item) continue;
        const current = context.board.get<ChatRequest>('chat_request', request.id);
        // An edit can replace the recipients while an earlier request in this pass was starting.
        const delivery = current.deliveries.find((entry) => entry.roleId === queued.roleId);
        if (!delivery || delivery.status !== 'queued') continue;
        if (!current.deepReviewRequest && !item.participants.includes(delivery.roleId)) {
          delivery.status = 'cancelled';
          saveRequest(context, current);
          continue;
        }
        if (waitingOnUser(context, request.threadId, delivery.roleId)) continue;
        let continuationPurpose: Run['purpose'];
        let profileEdit = false;
        if (current.userInputId) {
          const question = context.board.get<import('@pitchcrew/core').UserInputRequest>(
            'user_input',
            current.userInputId,
          );
          const origin = context.board.get<Run>('run', question.runId);
          if (question.status !== 'answered' || !questionContinuationAllowed(context, origin)) {
            cancelUserQuestions(
              context,
              (q) => q.id === question.id,
              'The originating agent’s permissions changed.',
            );
            continue;
          }
          continuationPurpose = origin.purpose;
          profileEdit =
            question.continuationRequestId === current.id && pendingProfileEdit(question);
        }
        const queue = ensureQueue(context, current.threadId, current.rootRunId);
        if (queue.paused) continue;
        const head = queueRequests(context, queue.id)[0];
        if (head?.id !== current.id) {
          if (head) pauseForUnfinishedHead(context, head);
          continue;
        }
        // Avoid reading Profile files for every queued action while its lane or all slots are busy.
        // Recheck admission after asynchronous validation below before reserving the delivery.
        if (
          launchProblem(context, {
            cardId: item.cardId,
            threadId: item.id,
            roleId: delivery.roleId,
            profileEdit,
            rootRunId: current.rootRunId ?? current.id,
          })
        )
          continue;
        const rewriteCardId = isExternalRewritePart(current, delivery.roleId) ? item.cardId : null;
        // A storage fault in the packet history fails this delivery alone; other lanes continue.
        const supersededRewrite = () => {
          if (!rewriteCardId) return false;
          try {
            return skipSupersededRewritePart(context, current, rewriteCardId, delivery.roleId);
          } catch (error) {
            failDelivery(context, current.id, delivery.roleId, queue.id, error, 'queued');
            return true;
          }
        };
        if (supersededRewrite()) continue;
        const deepRequest =
          current.deepReviewRequest ??
          (current.boardAction === 'deep-review' ? { cardId: item.cardId! } : undefined);
        const applicationDraft =
          current.boardAction === 'draft' || continuationPurpose === 'application-draft';
        const packetEvaluation =
          current.boardAction === 'reevaluate' || continuationPurpose === 'packet-evaluation';
        const maySkipWorkflow = current.boardAction
          ? ['draft', 'review'].includes(current.boardAction)
          : current.mode === 'workflow' && !deepRequest && !packetEvaluation;
        if (maySkipWorkflow && item.cardId) {
          const card = findEntity<Card>(context, 'card', item.cardId);
          const assigned = findEntity<Role>(context, 'role', delivery.roleId);
          const role =
            applicationDraft && assigned ? { ...assigned, workflow: 'writer' as const } : assigned;
          if (card && role) {
            const skipForState = current.boardAction ? workflowStateSkip : queuedWorkflowStateSkip;
            const skip = writerAwaitsReview(role, card)
              ? 'The packet still needs review. Queue Review packet before drafting changes.'
              : skipForState(role, card);
            if (skip) {
              skipStaleWorkflowDelivery(context, current, delivery.roleId, skip);
              continue;
            }
          }
        }
        const problem = await requestProblem(context, current);
        if (problem) {
          patchQueue(context, queue.id, { reason: problem });
          continue;
        }
        const role = context.board.get<Role>('role', delivery.roleId);
        const configuration =
          current.boardAction || current.routine
            ? role
            : { ...role, ...item.configurations[role.id] };
        if (
          !role.enabled ||
          role.retiredAt ||
          context.runtimesPending ||
          isRetiredRuntime(configuration.runtime) ||
          !context.runtimes.some(
            (runtime) =>
              runtime.id === configuration.runtime && !runtime.checking && runtime.available,
          ) ||
          context.configuring.has(role.id) ||
          context.runtimeMaintenance.held(configuration)
        )
          continue;
        if (
          launchProblem(context, {
            cardId: item.cardId,
            threadId: item.id,
            roleId: role.id,
            profileEdit,
            rootRunId: current.rootRunId ?? current.id,
          })
        )
          continue;
        // Older ordinary queues are themselves waiting for this exclusive edit.
        if (
          !profileEdit &&
          !(await queueMayStart(context, queue.id, current.rootRunId ?? current.id))
        )
          continue;
        // Setup awaited: a Remove, Edit, Stop or deletion may have been saved meanwhile.
        // Launch only the request as it is saved now; a changed one gets a fresh pass.
        if (!openConversation(context, request.threadId)) continue;
        if (
          JSON.stringify(context.board.get<ChatRequest>('chat_request', request.id)) !==
          JSON.stringify(current)
        ) {
          drainAgain.add(context);
          continue;
        }
        if (supersededRewrite()) continue;
        patchQueue(context, queue.id, { reason: '' });
        // Reserve delivery before setup awaits; another drain cannot duplicate it.
        delivery.status = 'running';
        saveRequest(context, current);
        try {
          const savedReview = deepRequest?.resumeId
            ? context.board.get<import('@pitchcrew/core').DeepReview>(
                'deep_review',
                deepRequest.resumeId,
              )
            : undefined;
          const card =
            item.cardId && current.mode === 'workflow'
              ? context.board.get<Card>('card', item.cardId)
              : undefined;
          if (card && preparesDraftBrief(current, role, card)) {
            await extractApplicationContext(context, card.id, role.id, {
              threadId: current.threadId,
              rootRunId: current.rootRunId ?? current.id,
              requestId: current.id,
            });
            continue;
          }
          const run = deepRequest
            ? await startDeepReview(
                context,
                deepRequest.cardId,
                savedReview?.options ?? current.deepReviewOptions ?? deepRequest.preferences ?? {},
                deepRequest.resumeId,
                { requestId: current.id, rootRunId: current.rootRunId ?? current.id },
                current.threadId,
              )
            : current.mode === 'workflow' || current.boardAction
              ? await context.startRun(
                  item.cardId!,
                  role.id,
                  undefined,
                  {
                    requestId: current.id,
                    rootRunId: current.rootRunId ?? current.id,
                    content: current.content,
                  },
                  applicationDraft,
                  packetEvaluation,
                )
              : await context.startChatRun(
                  role.id,
                  current.content,
                  item.cardId,
                  item.id,
                  undefined,
                  current.routine,
                  undefined,
                  current.attachments,
                  { requestId: current.id, rootRunId: current.rootRunId ?? current.id },
                );
          if (current.boardAction && !current.external)
            observeBoardDispatch(context, current.id, run.id);
          const latest = context.board.get<ChatRequest>('chat_request', current.id);
          const entry = latest.deliveries.find((entry) => entry.roleId === role.id)!;
          entry.runId = run.id;
          if (current.routine) {
            const routine = context.board.get<import('@pitchcrew/core').Routine>(
              'routine',
              current.routine.routineId,
            );
            context.board.record(
              'routine',
              { ...routine, lastRunId: run.id },
              'system',
              'Started queued routine',
            );
          }
          if (entry.status === 'paused' || entry.status === 'cancelled')
            context.controllers.get(run.id)?.abort();
          saveRequest(context, latest);
        } catch (error) {
          if (context.closing) return;
          if (
            error instanceof RuntimeHeldError ||
            error instanceof RuntimeLimitError ||
            error instanceof QueueBusyError
          ) {
            const latest = context.board.get<ChatRequest>('chat_request', current.id);
            const entry = latest.deliveries.find((entry) => entry.roleId === role.id)!;
            if (entry.status === 'running') {
              entry.status = 'queued';
              entry.error = error.message;
              saveRequest(context, latest);
            }
            continue;
          }
          if (error instanceof StaleWorkflowError) {
            skipStaleWorkflowDelivery(
              context,
              context.board.get<ChatRequest>('chat_request', current.id),
              role.id,
              error.message,
            );
            continue;
          }
          if (current.deepReviewRequest?.resumeId)
            failReviewContinuation(
              context,
              current.deepReviewRequest.resumeId,
              error instanceof Error ? error.message : 'Continuation failed.',
            );
          failDelivery(context, current.id, role.id, queue.id, error, 'running');
        }
      }
    }
  } catch (error) {
    reportDrainFailure(context, 'chat requests', error);
  } finally {
    draining.delete(context);
    if (drainAgain.has(context)) {
      drainAgain.delete(context);
      void drainConversationQueue(context);
    }
  }
};
/**
 * Stops one delivery that could not start, keeping why, and pauses its lane with that reason. A
 * queued delivery never ran, so its lifecycle stops it as paused rather than failed.
 */
const failDelivery = (
  context: CrewContext,
  requestId: string,
  roleId: string,
  queueId: string,
  error: unknown,
  from: 'queued' | 'running',
): void => {
  const latest = context.board.get<ChatRequest>('chat_request', requestId);
  const entry = latest.deliveries.find((entry) => entry.roleId === roleId);
  if (entry?.status !== from) return;
  entry.status = from === 'running' ? 'failed' : 'paused';
  entry.error = error instanceof Error ? error.message : 'Could not start the turn.';
  patchQueue(context, queueId, { paused: true, pauseKind: 'failed', reason: entry.error });
  saveRequest(context, latest);
};

const skipSupersededRewritePart = (
  context: CrewContext,
  request: ChatRequest,
  cardId: string,
  roleId: string,
): boolean => {
  const role = findEntity<Role>(context, 'role', roleId);
  const card = findEntity<Card>(context, 'card', cardId);
  if (
    !role ||
    workflowSeat(role) !== 'writer' ||
    !card ||
    !newerPacketSaved(context, card, 'chat_request', request.id)
  )
    return false;
  skipStaleWorkflowDelivery(context, request, roleId, newerPacketReason, false);
  return true;
};

/** Complete an inapplicable workflow delivery so later work on the job can continue. */
const skipStaleWorkflowDelivery = (
  context: CrewContext,
  request: ChatRequest,
  roleId: string,
  skip: string,
  notify = true,
): void => {
  const latest = context.board.get<ChatRequest>('chat_request', request.id);
  const entry = latest.deliveries.find((delivery) => delivery.roleId === roleId);
  if (!entry || (entry.status !== 'queued' && entry.status !== 'running')) return;
  entry.status = 'cancelled';
  entry.error = skip;
  saveRequest(context, latest);
  if (!notify) return;
  const thread = context.board
    .list<Conversation>('conversation')
    .find((item) => item.id === latest.threadId);
  context.addMessage(latest.threadId, 'system', roleId, skip, thread?.cardId ?? null, null);
};

/** The user assigns one message to several agents; the conversation's lead collects their results. */
export const sendDelegation = async (
  context: CrewContext,
  id: string,
  data: unknown,
): Promise<ChatRequest> => {
  const item = conversation(context, id);
  if (item.kind === 'history' || item.kind === 'agent_dm')
    throw new Error('This conversation is read-only.');
  const input = userDelegationInput.parse(data);
  const leadId = item.leadId ?? item.participants[0];
  if (!leadId || !item.participants.includes(leadId))
    throw new Error('Choose a lead for this conversation before delegating.');
  const lead = context.board.get<Role>('role', leadId);
  const leadConfig = { ...lead, ...item.configurations[leadId] };
  if (
    !lead.enabled ||
    lead.retiredAt ||
    !context.runtimes.some(
      (runtime) => runtime.id === leadConfig.runtime && (runtime.available || runtime.checking),
    )
  )
    throw new Error(`${lead.name} must be enabled with an available runtime to collect results.`);
  await Promise.all(
    [leadId, ...input.roleIds].map((roleId) => {
      const role = context.board.get<Role>('role', roleId);
      return context.runtimeMaintenance.refreshOnRetry({ ...role, ...item.configurations[roleId] });
    }),
  );
  if (sendIdentity(conversation(context, id)) !== sendIdentity(item))
    throw new Error('The conversation changed. Try sending again.');
  const request: ChatRequest = {
    id: randomUUID(),
    threadId: id,
    messageId: randomUUID(),
    content: input.content,
    attachments: [],
    createdAt: new Date().toISOString(),
    order: nextRequestOrder(context, 'queue'),
    deliveries: [],
  };
  context.board.db.transaction(() => {
    const round = startRound(context, {
      leadId,
      threadId: id,
      cardId: item.cardId,
      initiator: 'user',
      parentRunId: null,
      requestId: request.id,
      rootRunId: request.id,
      delegates: input.roleIds.map((roleId) => ({ roleId, content: input.content })),
    });
    request.roundId = round.id;
    context.addMessage(
      id,
      'user',
      item.kind === 'group' || item.kind === 'application' ? 'crew' : leadId,
      input.content,
      item.cardId,
      null,
      request.messageId,
    );
    saveRequest(context, request);
  })();
  void context.drainTasks();
  return request;
};
export const updateRequest = (context: CrewContext, id: string, data: unknown): ChatRequest => {
  const input = z
    .object({
      action: z.enum(['edit', 'remove', 'next', 'resume', 'up', 'down', 'interrupt']),
      content: z.string().trim().max(8000).optional(),
      references: z.array(chatReferenceInput).max(32).optional(),
    })
    .parse(data);
  if (['up', 'down', 'next'].includes(input.action)) {
    const request = context.board.get<ChatRequest>('chat_request', id);
    if (input.action === 'next' && ensureQueue(context, request.threadId, request.rootRunId).paused)
      throw new Error('Resume the queue first, or choose Send now and resume queue.');
    const entries = queueRequests(context, laneId(context, request.threadId, request.rootRunId));
    const index = entries.findIndex((r) => r.id === id);
    const before =
      input.action === 'next'
        ? (entries.find((r) => r.id !== id && !r.deliveries.some((d) => d.status === 'running'))
            ?.id ?? null)
        : input.action === 'up'
          ? (entries[index - 1]?.id ?? entries[index + 1]?.id ?? null)
          : (entries[index + 2]?.id ?? null);
    return moveQueueRequest(context, id, before);
  }
  const request = context.board.get<ChatRequest>('chat_request', id);
  const pending = request.deliveries.filter((delivery) =>
    deliveryLifecycle.is('unsent', delivery.status),
  );
  if (!pending.length && input.action !== 'remove')
    throw new Error('This request has no pending deliveries.');
  if (input.action === 'resume') {
    resumeHeadRequest(context, request);
    void drainConversationQueue(context);
    return context.board.get<ChatRequest>('chat_request', id);
  }
  if (input.action === 'edit') {
    if (request.fromHandoff)
      throw new Error('The handoff is already saved. Send a follow-up instead.');
    if (request.userInputId)
      throw new Error('Your answer is already saved. Send a correction instead.');
    if (
      request.deliveries.some(
        (delivery) => delivery.runId || !deliveryLifecycle.is('unsent', delivery.status),
      )
    )
      throw new Error('This message has started. Send a correction instead.');
    if (input.content === undefined || (!input.content && !request.attachments.length))
      throw new Error('Write a message or attach a file.');
    const item = conversation(context, request.threadId);
    const references = resolveChatReferences(
      context,
      item,
      input.content,
      input.references,
      request.external,
    );
    const targets = messageRecipients(input.content, item, request.external);
    if (!targets.length) throw new Error('Mention an agent participating in this conversation.');
    const paused = request.deliveries.some((delivery) =>
      deliveryLifecycle.is('stopped', delivery.status),
    );
    request.deliveries = targets.map((roleId) => ({
      roleId,
      status: paused ? 'paused' : 'queued',
      runId: null,
      error: '',
    }));
    request.content = input.content;
    request.references = references;
    const message = context.board.get<ChatMessage>('message', request.messageId);
    context.board.record(
      'message',
      { ...message, content: input.content, references },
      'user',
      'Edited queued message',
    );
  }
  if (input.action === 'remove')
    for (const delivery of request.deliveries)
      if (deliveryLifecycle.is('unsent', delivery.status)) delivery.status = 'cancelled';
  if (input.action === 'interrupt') {
    stopConversationWork(context, request.threadId);
    for (const saved of queueRequests(
      context,
      laneId(context, request.threadId, request.rootRunId),
    )) {
      if (saved.id === request.id) continue;
      for (const entry of saved.deliveries)
        if (entry.status === 'paused') entry.status = entry.runId ? 'cancelled' : 'queued';
      saveRequest(context, saved);
    }
    request.order =
      Math.min(
        Date.now(),
        ...context.board.list<ChatRequest>('chat_request').map((entry) => entry.order),
      ) - 1;
  }
  if (input.action === 'interrupt')
    for (const delivery of request.deliveries)
      if (
        deliveryLifecycle.is('stopped', delivery.status) &&
        canReadConversation(context, delivery.roleId, request.threadId)
      )
        delivery.status = 'queued';
  if (input.action === 'interrupt') {
    patchQueue(context, laneId(context, request.threadId, request.rootRunId), {
      paused: false,
      pauseKind: undefined,
      reason: '',
      order: nextOrder(context),
    });
    for (const delivery of request.deliveries)
      if (delivery.status === 'queued') {
        delivery.error = '';
        delivery.runId = null;
      }
  }
  saveRequest(context, request);
  if (input.action === 'remove')
    cancelUserQuestions(
      context,
      (q) =>
        q.continuationRequestId === request.id ||
        context.board.get<Run>('run', q.runId).requestId === request.id,
      'The queued task was removed by the user.',
    );
  void drainConversationQueue(context);
  return context.board.get<ChatRequest>('chat_request', id);
};

const draining = new WeakSet<CrewContext>();
const drainAgain = new WeakSet<CrewContext>();
