import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import { sourceArguments } from '../process.ts';
import { failureDetails } from '@pitchcrew/core/operational-logs';
import {
  recordRunPhase,
  recordRuntimeActivity,
  reportRuntimeFailure,
  finishChatActivity,
} from './chat-activity.ts';
import { QueueBusyError, reserveLaunch } from './queue/admission.ts';
import { newerPacketReason } from './queue/packet-version.ts';
import { assertSubmitterExport } from './queue/submitter.ts';
import { ensureQueue, patchQueue, runLane } from './queue/state.ts';
import { abortRunChains, findEntity, tasksWithStatus } from './queue/queries.ts';
import { recordOperationalLog } from '../telemetry/logs.ts';
import { observeSkills } from '../telemetry/funnel.ts';
import { documentReviewCycle } from '../quality/repair.ts';
import { guideForRun, finishWritingCorrection } from '../quality/writing.ts';
import { correctableDraft } from '../quality/corrections.ts';
import {
  endQuestionTurn,
  finishUserContinuation,
  waitingOnUser,
  cancelUserQuestions,
} from './user-input/lifecycle.ts';
import { finishDelivery } from './queue/deliveries.ts';
import { startTaskRun } from './task-start.ts';
import { relatedConversation } from './conversations.ts';
import { drainConversationQueue } from './conversation-queue.ts';
import { requireRole } from './role-lookup.ts';
import { assertProfileReady } from '../profile-sources/mutation.ts';
import { runConfiguration, packetDigest } from './pipeline/snapshots.ts';
import { adapters } from '@pitchcrew/adapters';
import { beginAiRun } from '../telemetry/ai.ts';
import {
  cardLifecycle,
  isRetiredRuntime,
  retiredRuntimeMessage,
  runResultSchema,
  workflowSeat,
  type AgentTask,
  type Card,
  type ChatMessage,
  type Conversation,
  type ChatRequest,
  type ProfileFile,
  type Role,
  type RoleId,
  type Run,
  type RunResult,
  type RuntimeActivity,
  type RuntimeToolFailure,
  type ActivityToolKind,
} from '@pitchcrew/core';
import { readProfile, warningFeedback, writePacket } from '@pitchcrew/packet';
import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import type { CrewContext, ResultEvidence } from './types.ts';
import { mergeSkillDeliveries, runSkillDelivery } from '@pitchcrew/core/skill-delivery';
import { finishRunSkills, snapshotSkillReads } from './skill-reads.ts';
import { assertConfirmedContext, assertExtractedContext, digestPacket } from '@pitchcrew/board';
import { draftingCard, missingPersonalAnswers } from '@pitchcrew/core';
import { assertApplicationRuntime } from './application-context/runtime.ts';
import { applicationUserAnswers, applicationUserDecisions } from './application-context/answers.ts';
import { changeSummary } from './change-summary.ts';
import { applyPacketEvaluation } from './packet-evaluation.ts';
import {
  StaleWorkflowError,
  checkQueuedWorkflow,
  queuedWorkflowStateSkip,
  writerAwaitsReview,
} from './workflow-state.ts';

const strandedDraftMessage =
  'The job is still marked as drafting. Move it to Changes requested, then retry the draft.';

const startRunPrepared = async (
  crewContext: CrewContext,
  cardId: string,
  roleId: RoleId,
  task?: AgentTask,
  delivery?: { requestId: string; rootRunId: string; content: string },
  applicationDraft = false,
  packetEvaluation = false,
): Promise<Run> => {
  if (crewContext.closing) throw new Error('The daemon is stopping.');
  assertProfileReady(crewContext);
  if (crewContext.profileWriting) throw new Error('Wait for the profile update to finish.');
  const profileRevision = crewContext.profileRevision;
  if (crewContext.configuring.has(roleId)) throw new Error('Wait for this role’s settings update.');
  const storedRole = requireRole(crewContext, roleId);
  let role = applicationDraft ? { ...storedRole, workflow: 'writer' as const } : storedRole;
  const skills = crewContext.skills(roleId);
  const card = crewContext.board.get<Card>('card', cardId);
  const correction =
    task && !packetEvaluation ? checkQueuedWorkflow(crewContext, role, card, task) : undefined;
  const correctionRequest = correction
    ? crewContext.board.get<ChatMessage>('message', correction.messageId).content
    : undefined;
  if (!role.enabled) throw new Error('Enable this role in Crew first.');
  if (isRetiredRuntime(role.runtime)) throw new Error(retiredRuntimeMessage(role.runtime));
  if (!crewContext.runtimes.find((r) => r.id === role.runtime)?.available)
    throw new Error('This runtime is not installed. Check Crew settings.');
  if (crewContext.board.hasActiveRun(cardId))
    throw new Error('This application already has an active run.');
  const seat = workflowSeat(role);
  if (packetEvaluation && (seat !== 'scout' || !card.packet))
    throw new Error('Choose a Scout and draft a packet before reevaluating.');
  if (card.owner) throw new Error('This application is owned by another run.');
  if (seat === 'chat') throw new Error('This role has no application workflow seat. Use chat.');
  if (seat === 'writer' && card.state === 'drafting') throw new Error(strandedDraftMessage);
  assertApplicationRuntime(role, crewContext.runtimes);
  const skip = !task && !packetEvaluation && queuedWorkflowStateSkip(role, card);
  if (skip) throw new StaleWorkflowError(skip);
  if (task && writerAwaitsReview(role, card))
    throw new QueueBusyError('Waiting for Reviewer to save blocking corrections.');
  const applicationContext =
    seat === 'scout' ? assertExtractedContext(card) : assertConfirmedContext(card);
  const userAnswers = applicationUserAnswers(
    crewContext,
    cardId,
    roleId,
    packetEvaluation
      ? 'packet-evaluation'
      : seat === 'scout'
        ? 'fit'
        : seat === 'writer'
          ? 'application-draft'
          : 'application-review',
  );
  const allowed = {
    scout: card.state === 'lead',
    writer: cardLifecycle.is('draftable', card.state),
    reviewer: cardLifecycle.is('reviewable', card.state),
  };
  if (!packetEvaluation && !allowed[seat])
    throw new Error(`The ${roleId} cannot run on a card in ${card.state}.`);
  const sourceThread =
    task?.threadId ??
    (delivery
      ? crewContext.board
          .list<ChatRequest>('chat_request')
          .find((request) => request.id === delivery.requestId)?.threadId
      : undefined);
  const browserConversation = crewContext.board
    .list<Conversation>('conversation')
    .find((conversation) =>
      sourceThread
        ? conversation.id === sourceThread
        : conversation.kind === 'application' && conversation.cardId === cardId,
    );
  const browserMode = browserConversation?.configurations[roleId]?.browserMode;
  if (browserMode !== undefined) role = { ...role, browserMode };
  const profile = await readProfile(crewContext.directory);
  if (!profile.length) throw new Error('Add your profile notes before starting the crew.');
  const run: Run = {
    writingGuide: seat === 'scout' ? undefined : guideForRun(crewContext),
    writingCorrectionId: correction?.id,
    id: randomUUID(),
    profileDigest: createHash('sha256').update(JSON.stringify(profile)).digest('hex'),
    cardId,
    roleId,
    runtime: role.runtime,
    configuration: runConfiguration(role, skills),
    inputPacketDigest: packetDigest(card),
    status: 'running',
    message: 'Starting role…',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    mode: 'workflow',
    purpose: packetEvaluation
      ? 'packet-evaluation'
      : seat === 'writer'
        ? 'application-draft'
        : seat === 'reviewer'
          ? 'application-review'
          : 'fit',
    contextRevision: applicationContext.revision,
    threadId:
      task?.threadId ??
      relatedConversation(
        crewContext,
        'application',
        cardId,
        roleId,
        cardId,
        `${card.company}: Application work`,
      ).id,
    ...(task ? { rootRunId: task.rootRunId, taskId: task.id } : {}),
  };
  if (waitingOnUser(crewContext, run.threadId!, roleId))
    throw new Error('Answer or cancel this agent’s pending question first.');
  if (delivery) {
    run.requestId = delivery.requestId;
    run.rootRunId = delivery.rootRunId;
  }
  const dir = join(crewContext.directory, 'roles', roleId, 'runs', run.id);
  await crewContext.writeRunInstructions(dir, role, skills);
  if (ensureQueue(crewContext, run.threadId!, run.rootRunId).paused)
    throw new QueueBusyError('This queue was paused while the action was starting.');
  const currentCard = crewContext.board.get<Card>('card', cardId);
  const hasActiveRun = crewContext.board.hasActiveRun(cardId);
  if (task && correction && correctableDraft(currentCard))
    checkQueuedWorkflow(crewContext, role, currentCard, task);
  if (!packetEvaluation && currentCard.state !== card.state) {
    if (seat === 'writer' && currentCard.state === 'drafting') {
      if (hasActiveRun)
        throw new Error(
          'Another run started drafting this job during setup. Wait for it to finish, then retry the draft.',
        );
      if (!currentCard.owner) throw new Error(strandedDraftMessage);
    }
    const skip = queuedWorkflowStateSkip(role, currentCard, task);
    if (skip) throw new StaleWorkflowError(skip);
  }
  if (
    task &&
    seat === 'writer' &&
    currentCard.packet &&
    packetDigest(currentCard) !== run.inputPacketDigest
  )
    throw new StaleWorkflowError(newerPacketReason);
  if (task && writerAwaitsReview(role, currentCard))
    throw new QueueBusyError('Waiting for Reviewer to save blocking corrections.');
  if (
    crewContext.closing ||
    crewContext.profileWriting ||
    crewContext.profileRevision !== profileRevision ||
    (task &&
      (crewContext.board.get<AgentTask>('task', task.id).status !== 'queued' ||
        !crewContext.taskPermissionsAllow(task))) ||
    hasActiveRun ||
    currentCard.state !== card.state ||
    Boolean(currentCard.owner) ||
    (packetEvaluation && packetDigest(currentCard) !== run.inputPacketDigest) ||
    currentCard.applicationContext?.revision !== applicationContext.revision ||
    crewContext.configuring.has(roleId) ||
    JSON.stringify(requireRole(crewContext, roleId)) !== JSON.stringify(storedRole)
  )
    throw new Error('This application changed or was claimed by another run. Refresh and retry.');
  if (task) assertSubmitterExport(crewContext, roleId, cardId);
  const controller = new AbortController();
  crewContext.controllers.set(run.id, controller);
  const token = randomUUID();
  crewContext.capabilities.set(token, { runId: run.id, cardId, roleId });
  if (seat === 'writer') crewContext.board.move(cardId, 'drafting', 'orchestrator');
  if (seat === 'reviewer' && card.state !== 'in_review')
    crewContext.board.crewMove(
      // The re-read card keeps edits saved during setup, such as tags.
      {
        ...currentCard,
        state: 'in_review',
        packetReview: undefined,
        updatedAt: new Date().toISOString(),
      },
      'orchestrator',
      'Started fresh review of the existing packet',
    );
  crewContext.board.updateCard(
    cardId,
    { owner: roleId },
    'orchestrator',
    `${role.name} claimed this application`,
  );
  crewContext.board.record('run', run, 'orchestrator', `Started ${role.name} on ${role.runtime}`);
  startTaskRun(crewContext, run);
  recordRunPhase(crewContext, run.id, 'Starting runtime…');
  const context = {
    writingGuide: run.writingGuide,
    request: correctionRequest,
    deadline: { expiresAt: Date.now() + 30 * 60_000 },
    card: draftingCard(crewContext.board.get<Card>('card', cardId), run.purpose),
    purpose: run.purpose,
    userAnswers,
    userDecisions: applicationUserDecisions(crewContext, cardId),
    role,
    skills,
    profile,
    packetRules: crewContext.packetRules.current().rules,
    directory: dir,
    mcp: {
      command: process.execPath,
      args: sourceArguments(crewContext.mcpEntry),
      env: { PITCHCREW_RUN_TOKEN: token, PITCHCREW_DAEMON_URL: crewContext.daemonUrl },
    },
    signal: controller.signal,
    onPhase: (phase: string) => recordRunPhase(crewContext, run.id, phase),
    onActivity: (activity: RuntimeActivity) =>
      recordRuntimeActivity(crewContext, run.id, token, activity),
    onToolFailure: (failure: RuntimeToolFailure & { kind: ActivityToolKind }) =>
      reportRuntimeFailure(crewContext, run.id, token, failure),
    onMessage: (message: string) => {
      const current = crewContext.board.get<Run>('run', run.id);
      if (current.status === 'running') {
        crewContext.board.record('run', { ...current, message }, roleId, message);
        if (message !== 'Agent started. Preparing a reply…') {
          recordRunPhase(crewContext, run.id, message);
          return;
        }
      }
      crewContext.publishChat();
    },
  };
  const ai = beginAiRun(crewContext.diagnostics, 'workflow');
  let failure: unknown;
  void ai
    .observe(() => adapters[role.runtime].run(context), controller.signal)
    .then(async (result) => {
      if (endQuestionTurn(crewContext, run)) return;
      if (controller.signal.aborted) throw new Error('Run cancelled.');
      if (packetEvaluation) applyPacketEvaluation(crewContext, run, result);
      else
        await crewContext.applyResult(cardId, role, result, profile, controller.signal, {
          contextRevision: applicationContext.revision,
          runId: run.id,
          ...(seat === 'writer'
            ? { draft: { skills, readSkillIds: snapshotSkillReads(crewContext, run.id) } }
            : {}),
        });
      if (correction && result.role === 'writer')
        finishWritingCorrection(
          crewContext,
          correction.id,
          crewContext.board.get<Card>('card', cardId).packet!,
        );
      if (seat !== 'scout') await documentReviewCycle(crewContext, run, profile, controller.signal);
      crewContext.board.record(
        'run',
        {
          ...crewContext.board.get<Run>('run', run.id),
          status: 'completed',
          outputPacketDigest: packetDigest(crewContext.board.get<Card>('card', cardId)),
          message: `${role.name} finished`,
          finishedAt: new Date().toISOString(),
        },
        roleId,
        `${role.name} completed its work`,
      );
    })
    .catch((error) => {
      if (endQuestionTurn(crewContext, run)) return;
      if (!controller.signal.aborted) failure = error;
      ai.fail(error);
      recordOperationalLog(crewContext.diagnostics, {
        code: controller.signal.aborted ? 'runtime_run_cancelled' : 'runtime_run_failed',
        area: 'workflow',
        ...(controller.signal.aborted
          ? { failure_category: 'aborted' as const }
          : failureDetails(error)),
      });
      const message = error instanceof Error ? error.message : 'Run failed.';
      const runtimeLimit =
        !controller.signal.aborted && error instanceof RuntimeLimitError ? error.limit : undefined;
      if (runtimeLimit) crewContext.runtimeMaintenance.holdLimit(runtimeLimit);
      crewContext.board.record(
        'run',
        {
          ...crewContext.board.get<Run>('run', run.id),
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          ...(runtimeLimit ? { runtimeLimit } : {}),
          message,
          finishedAt: new Date().toISOString(),
        },
        roleId,
        message,
      );
      const current = crewContext.board.get<Card>('card', cardId);
      if (!packetEvaluation && current.state === 'drafting')
        crewContext.board.move(
          cardId,
          'changes_requested',
          roleId,
          'Draft failed; retry the writer',
        );
    })
    .finally(async () => {
      const outcome = crewContext.board.get<Run>('run', run.id).status;
      ai.finish(outcome === 'running' ? 'failed' : outcome);
      await crewContext.computer.stop(run.id, failure);
      crewContext.board.updateCard(cardId, { owner: null }, 'orchestrator', 'Released application');
      if (
        !packetEvaluation &&
        crewContext.board.get<Run>('run', run.id).status === 'waiting' &&
        crewContext.board.get<Card>('card', cardId).state === 'drafting'
      )
        crewContext.board.move(
          cardId,
          'changes_requested',
          roleId,
          'Writer is waiting for your answer',
        );
      finishRunSkills(crewContext, run.id, card.sample ? undefined : { skills });
      finishChatActivity(crewContext, run.id);
      crewContext.controllers.delete(run.id);
      crewContext.capabilities.delete(token);
      finishUserContinuation(crewContext, run);
      crewContext.finishTask(run);
      finishDelivery(crewContext, run);
      void drainConversationQueue(crewContext);
      void crewContext.drainTasks();
    });
  return run;
};
export const applyResult = async (
  crewContext: CrewContext,
  cardId: string,
  role: Role,
  data: unknown,
  profile: ProfileFile[] = [],
  signal?: AbortSignal,
  evidence?: ResultEvidence,
): Promise<void> => {
  const result: RunResult = runResultSchema.parse(data);
  if (result.role !== workflowSeat(role)) throw new Error('Result role does not match the run.');
  const context =
    result.role === 'scout'
      ? assertExtractedContext(crewContext.board.get<Card>('card', cardId))
      : assertConfirmedContext(crewContext.board.get<Card>('card', cardId));
  const assertCurrent = () => {
    if (signal?.aborted) throw new Error('Run cancelled.');
    const current =
      result.role === 'scout'
        ? assertExtractedContext(crewContext.board.get<Card>('card', cardId))
        : assertConfirmedContext(crewContext.board.get<Card>('card', cardId));
    if (
      current.revision !== context.revision ||
      (evidence && evidence.contextRevision !== current.revision)
    )
      throw new Error('Application context changed during this run. Confirm and run again.');
  };
  assertCurrent();
  const summary = changeSummary(result, crewContext.board.get<Card>('card', cardId).packet);
  if (result.role === 'scout') {
    crewContext.board.updateCard(
      cardId,
      { fit: result.fit, feedback: result.reasons },
      role.id,
      `Evaluated job fit: ${summary}`,
    );
  }
  if (result.role === 'writer') {
    const check = await crewContext.packetRules.check(result.packet, profile);
    assertCurrent();
    if (check.errors.length) throw new Error(check.errors.join('\n'));
    await writePacket(crewContext.directory, cardId, result.packet);
    assertCurrent();
    const current = crewContext.board.get<Card>('card', cardId);
    const draft = evidence?.draft;
    const runDeliveries =
      draft && runSkillDelivery(draft.skills, draft.readSkillIds, draft.selectedSkills);
    const packetSkills =
      runDeliveries && draft.preservePrevious && current.packetSkills
        ? mergeSkillDeliveries(current.packetSkills, runDeliveries)
        : runDeliveries;
    const firstStyleOffer =
      !current.packet && !current.documentStyleOffer && !current.documentStyle;
    crewContext.board.updateCard(
      cardId,
      {
        packet: result.packet,
        packetSkills,
        ...(firstStyleOffer
          ? {
              documentStyleOffer: {
                roleId: role.id,
                createdAt: new Date().toISOString(),
                threadId: findEntity<Run>(crewContext, 'run', evidence?.runId)?.threadId,
              },
            }
          : {}),
        packetContextRevision: context.revision,
        packetReview: undefined,
        packetChanges: result.changes
          ? { packetDigest: digestPacket(cardId, result.packet), notes: result.changes }
          : undefined,
        feedback: warningFeedback(check.warnings),
      },
      role.id,
      `Drafted application packet: ${summary}`,
    );
    crewContext.board.move(cardId, 'in_review', role.id);
    if (!current.sample && draft && runDeliveries)
      observeSkills(crewContext, draft.skills, runDeliveries, {
        draft_kind: current.packet ? 'revision' : 'initial',
      });
  }
  if (result.role === 'reviewer') {
    const card = crewContext.board.get<Card>('card', cardId);
    const packet = card.packet;
    if (!packet) throw new Error('No packet to review.');
    const check = await crewContext.packetRules.check(packet, profile);
    assertCurrent();
    if (
      !crewContext.board.get<Card>('card', cardId).packet ||
      digestPacket(cardId, crewContext.board.get<Card>('card', cardId).packet!) !==
        digestPacket(cardId, packet)
    )
      throw new Error('Packet changed during review.');
    const missing = missingPersonalAnswers(context).map(
      (r) => `Answer required personal question: ${r.question}`,
    );
    const blockers = [
      ...check.errors,
      ...missing,
      ...result.feedback.map((item) => item.trim()).filter(Boolean),
    ];
    if (!result.passed && !blockers.length)
      throw new Error('Reviewer did not include blocking corrections. Run the review again.');
    const passed = result.passed && blockers.length === 0;
    if (passed && !result.summary)
      throw new Error(
        'Reviewer passed the packet without a summary for you. Run the review again.',
      );
    const feedback = [
      ...new Set([
        ...blockers,
        ...warningFeedback(result.suggestions ?? []),
        ...warningFeedback(check.warnings),
      ]),
    ];
    const reviewSummary = changeSummary(
      {
        ...result,
        feedback,
        // Describe server-enforced blockers when they override the agent's verdict.
        changeSummary: passed === result.passed ? result.changeSummary : undefined,
      },
      packet,
    );
    crewContext.board.db.transaction(() => {
      crewContext.board.updateCard(
        cardId,
        {
          feedback,
          packetContextRevision: context.revision,
          packetReview: passed
            ? {
                contextRevision: context.revision,
                packetDigest: digestPacket(cardId, packet),
                runId: evidence?.runId ?? 'local-review',
                reviewedAt: new Date().toISOString(),
                summary: result.summary,
              }
            : undefined,
        },
        role.id,
        `${passed ? 'Reviewer approved the packet' : 'Reviewer requested changes'}: ${reviewSummary}`,
      );
      crewContext.board.move(cardId, passed ? 'agreed' : 'changes_requested', role.id);
    })();
  }
};
export const cancelRun = (context: CrewContext, id: string): void => {
  const reviewRun = context.board.get<Run>('run', id);
  const parentId = reviewRun.deepReviewId
    ? (context.deepReviewExecutions.get(reviewRun.deepReviewId)?.runId ?? id)
    : id;
  // Check before pausing: a stale Stop must not leave the queue on hold with nothing running.
  const controller = context.controllers.get(parentId);
  if (!controller) throw new Error('This run is no longer active.');
  const lane = runLane(context, reviewRun);
  const queue = findEntity<import('@pitchcrew/core').WorkQueue>(context, 'work_queue', lane);
  if (queue && !queue.id.startsWith('routine:'))
    patchQueue(context, queue.id, { paused: true, pauseKind: 'user', reason: 'Paused by you.' });
  controller.abort();
  const run = context.board.get<Run>('run', id);
  const rootRunId = run.rootRunId ?? run.id;
  cancelUserQuestions(
    context,
    (q, header) => {
      const origin = header(q.runId);
      return (origin.rootRunId ?? origin.id) === rootRunId;
    },
    'The run chain was stopped by the user.',
  );
  abortRunChains(context, new Set([rootRunId]));
  context.publishChat();
  for (const task of tasksWithStatus(context, ['queued']).filter((t) => t.rootRunId === rootRunId))
    context.board.record(
      'task',
      { ...task, status: 'cancelled', error: 'The run chain was stopped by the user.' },
      'user',
      'Cancelled queued crew task',
    );
};

export const startRun = async (
  context: CrewContext,
  ...args: Parameters<CrewContext['startRun']>
): Promise<Run> => {
  if (!args[2] && !args[3])
    await context.runtimeMaintenance.refreshOnRetry(requireRole(context, args[1]));
  const [cardId, roleId, task, delivery] = args;
  const threadId =
    task?.threadId ??
    (delivery
      ? context.board.get<ChatRequest>('chat_request', delivery.requestId).threadId
      : relatedConversation(
          context,
          'application',
          cardId,
          roleId,
          cardId,
          `${context.board.get<Card>('card', cardId).company}: Application work`,
        ).id);
  const queue = ensureQueue(context, threadId);
  const limit = context.runtimeMaintenance.limit(requireRole(context, roleId).runtime);
  if (limit) throw new RuntimeLimitError(limit);
  if (!task && !delivery)
    patchQueue(context, queue.id, { paused: false, pauseKind: undefined, reason: '' });
  return reserveLaunch(
    context,
    { cardId, roleId, threadId, isolated: true, rootRunId: task?.rootRunId ?? delivery?.rootRunId },
    () =>
      context.runtimeMaintenance.guard(
        requireRole(context, args[1]),
        () => startRunPrepared(context, ...args),
        false,
        () => requireRole(context, args[1]),
      ),
  );
};
