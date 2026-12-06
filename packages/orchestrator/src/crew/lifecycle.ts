import { workspaceQueue } from './queue/projection.ts';
import { ensureQueue, patchQueue } from './queue/state.ts';
import { activeRuns, queuedChatRequests } from './queue/queries.ts';
import { workspaceRuns, workspaceEvents } from './workspace-projection.ts';
import {
  cachedWorkspaceCards,
  cachedWorkspaceChatRequests,
  cachedWorkspaceMessages,
  cachedWorkspaceTasks,
  cachedWorkspaceUserInputs,
} from './workspace-sections.ts';
import { runSkills, runsWithStatus, type BlobCache } from '@pitchcrew/board';
import { workspaceApprovals, workspaceComputerApprovals } from './workspace-approvals.ts';
import { activityRuns, finishChatActivity, restoreActivityCheckpoints } from './chat-activity.ts';
import { recordOperationalLog } from '../telemetry/logs.ts';
import { endQuestionTurn } from './user-input/lifecycle.ts';
import { reconcileExportApprovalQuestions } from './user-input/export-approval.ts';
import {
  computerApprovalLifecycle,
  deliveryLifecycle,
  taskLifecycle,
  type PipelineReview,
  type AgentTask,
  type ChatRequest,
  type UserInputRequest,
  type WorkspaceMessages,
  type Approval,
  type Card,
  type ChatMessage,
  type ComputerApproval,
  type ConversationSession,
  type Role,
  type RoleProposal,
  type Run,
  type SkillProposal,
  type Snapshot,
  type TrackingSignal,
  type TrackingScan,
} from '@pitchcrew/core';
import { artifactPages, readProfile } from '@pitchcrew/packet';
import { qualitySnapshot } from '../quality/snapshot.ts';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CrewContext, SnapshotOptions } from './types.ts';
import { refreshOpenRounds, taskParentRun } from './delegation-rounds.ts';
import { migrateConversations, conversations } from './conversations.ts';
import { routines, seedStarterRoutines } from './routines/index.ts';
import { instructionUpdates } from './instruction-updates.ts';
import { missingRecommendedRoles, seedRecommendedRoles } from './runtime-recommendations.ts';
import { checkRuntimesAfterStartup, restoreRuntimes } from './models.ts';

/** The full snapshot's runs carry their launch skills; a stored run may keep them as a marker. */
const fullRuns = (context: CrewContext): Run[] => {
  const cache: BlobCache = new Map();
  return context.board
    .list<Run>('run')
    .reverse()
    .map((run) =>
      run.configuration
        ? {
            ...run,
            configuration: { ...run.configuration, skills: runSkills(context.board, run, cache) },
          }
        : run,
    );
};

export const initialize = async (
  context: CrewContext,
  seedSkills: boolean = true,
  deferRuntimeCheck: boolean = false,
): Promise<void> => {
  context.initializing = true;
  const interruptedTasks: AgentTask[] = [];
  try {
    await context.connectors.initialize();
    await context.detectors.initialize();
    for (const approval of context.board
      .list<ComputerApproval>('computer_approval')
      .filter((a) => computerApprovalLifecycle.is('open', a.status)))
      context.board.record(
        'computer_approval',
        {
          ...approval,
          status: 'rejected',
          error: 'The daemon restarted; browser approval expired.',
        },
        'system',
        'Expired interrupted browser action',
      );
    for (const folder of ['profile', 'roles', 'packets'])
      await mkdir(join(context.directory, folder), { recursive: true });
    for (const runId of restoreActivityCheckpoints(context)) finishChatActivity(context, runId);
    // Indexed: historical runs keep large frozen configurations that recovery never needs.
    for (const run of activeRuns(context)) {
      recordOperationalLog(context.diagnostics, { code: 'daemon_run_recovered', area: 'daemon' });
      for (const session of context.board.list<ConversationSession>('conversation_session'))
        if (session.threadId === run.threadId && session.roleId === run.roleId && !session.invalid)
          context.board.record(
            'conversation_session',
            { ...session, invalid: true },
            'system',
            'Invalidated interrupted runtime session',
          );
      if (!endQuestionTurn(context, run))
        context.board.record(
          'run',
          {
            ...run,
            status: 'failed',
            message: 'The daemon stopped during this run. Retry the role.',
            finishedAt: new Date().toISOString(),
          },
          'system',
          'Recovered interrupted run',
        );
      finishChatActivity(context, run.id);
      if (!run.cardId || run.mode === 'chat') continue;
      const card = context.board.get<Card>('card', run.cardId);
      if (card.owner)
        context.board.updateCard(card.id, { owner: null }, 'system', 'Released interrupted run');
      if (card.state === 'drafting')
        context.board.move(
          card.id,
          'changes_requested',
          'system',
          'Draft interrupted; retry writer',
        );
    }
    for (const report of context.board
      .list<import('@pitchcrew/core').DeepReview>('deep_review')
      .filter((r) => r.status === 'running')) {
      const question = context.board
        .list<import('@pitchcrew/core').UserInputRequest>('user_input')
        .find(
          (q) =>
            q.status === 'pending' &&
            context.board.get<Run>('run', q.runId).deepReviewId === report.id,
        );
      const summary = question
        ? 'Waiting for your answer'
        : 'The daemon stopped during this deep review. Start a fresh review; completed work remains in history.';
      context.board.record(
        'deep_review',
        {
          ...report,
          status: question ? 'waiting' : 'failed',
          summary,
          error: question ? undefined : 'Interrupted by daemon restart.',
          currentPacketDigest: question
            ? context.board.get<Run>('run', question.runId).inputPacketDigest
            : report.currentPacketDigest,
          remainingMs: question
            ? Math.max(1000, Date.parse(report.deadlineAt) - Date.parse(question.createdAt))
            : undefined,
          finishedAt: question ? null : new Date().toISOString(),
        },
        'system',
        'Recovered interrupted deep review',
      );
      if (question) {
        const parent = context.board.get<Run>('run', report.runId);
        context.board.record(
          'run',
          { ...parent, status: 'waiting', message: summary },
          'system',
          summary,
        );
      }
    }
    for (const child of context.board
      .list<import('@pitchcrew/core').ReviewSubagent>('review_subagent')
      .filter((r) => r.status === 'running'))
      context.board.record(
        'review_subagent',
        {
          ...child,
          status: 'cancelled',
          error: 'Interrupted by daemon restart.',
          finishedAt: new Date().toISOString(),
        },
        'system',
        'Recovered interrupted review subagent',
      );
    for (const task of context.board
      .list<AgentTask>('task')
      .filter((t) => taskLifecycle.is('recoverable', t.status))) {
      const parent = task.runId
        ? context.board.get<Run>('run', task.runId)
        : (taskParentRun(context, task) ?? { status: 'completed' as const });
      if (task.status === 'queued' && parent.status === 'completed') continue;
      const status = parent.status === 'waiting' ? (task.runId ? 'waiting' : 'queued') : 'failed';
      context.board.record(
        'task',
        {
          ...task,
          status,
          error: status === 'failed' ? 'The daemon stopped. Retry or skip this follow-up.' : '',
        },
        'system',
        'Recovered interrupted crew task',
      );
      if (status === 'failed') interruptedTasks.push(task);
    }
    // Runtime checks run after the app is usable, except on the first run, which recommends
    // runtimes for the default roles it seeds. Without saved health (an upgrade from a version
    // before it was saved) runtimes show as being checked. Recovery of an interrupted runtime
    // update may still check that runtime here.
    const firstRun = missingRecommendedRoles(context);
    if (firstRun) await context.detect();
    else restoreRuntimes(context);
    await context.runtimeMaintenance.recover();
    await seedRecommendedRoles(context);
    if (seedSkills) await context.seedStarterSkills(true);
    seedStarterRoutines(context);
    for (const role of context.board.list<Role>('role')) await context.writeRole(role);
    migrateConversations(context);
    for (const task of interruptedTasks) {
      const queue = ensureQueue(context, task.threadId, task.rootRunId);
      if (!queue.id.startsWith('routine:'))
        patchQueue(context, queue.id, {
          paused: true,
          pauseKind: 'interrupted',
          reason: 'Interrupted by daemon restart. Retry or skip this follow-up.',
        });
    }
    refreshOpenRounds(context);
    for (const request of context.board.list<import('@pitchcrew/core').ChatRequest>(
      'chat_request',
    )) {
      if (!request.deliveries.some((delivery) => deliveryLifecycle.is('moving', delivery.status)))
        continue;
      for (const delivery of request.deliveries)
        if (delivery.status === 'running')
          delivery.status =
            delivery.runId && context.board.get<Run>('run', delivery.runId).status === 'waiting'
              ? 'waiting'
              : 'paused';
      context.board.record('chat_request', request, 'system', 'Recovered saved user request');
      const queue = ensureQueue(context, request.threadId, request.rootRunId);
      if (request.deliveries.some((d) => d.status === 'paused' && d.runId))
        patchQueue(context, queue.id, {
          paused: true,
          pauseKind: 'interrupted',
          reason: 'Interrupted by daemon restart. Retry or skip this request.',
        });
    }
    reconcileExportApprovalQuestions(context, queuedChatRequests(context));
    // The daemon starts the check once its listener serves the app; direct callers start it here.
    if (!firstRun && !deferRuntimeCheck) void checkRuntimesAfterStartup(context);
  } finally {
    context.initializing = false;
  }
};
export const snapshot = async (
  context: CrewContext,
  options?: SnapshotOptions,
): Promise<Snapshot> => {
  // Finish filesystem reads before collecting board state, so no run can advance between entities.
  const profile = await readProfile(context.directory);
  const deferDetails = options?.workspace && options.deferWorkspaceDetails === true;
  // The cached workspace sections are frozen and shared (`crew/frozen.ts`). The wire type is
  // mutable, so they are cast below; any write to them throws.
  const snapshot: Snapshot = {
    quality: qualitySnapshot(context, profile),
    queue: workspaceQueue(context),
    userInputs: deferDetails
      ? (cachedWorkspaceUserInputs(context.board) as UserInputRequest[])
      : context.board.list('user_input'),
    conversations: conversations(context),
    chatRequests: options?.workspace
      ? (cachedWorkspaceChatRequests(context.board) as ChatRequest[])
      : context.board.list('chat_request'),
    memories: context.board
      .list<import('@pitchcrew/core').AgentMemory>('agent_memory')
      .filter((memory) => !memory.deleted),
    onboarding: context.onboarding.get(),
    packetRules: context.packetRules.current(),
    instructionUpdates: instructionUpdates(context),
    skillUpdates: context.skillUpdateChecks.current(context),
    trackingSignals: context.board.list<TrackingSignal>('tracking_signal'),
    trackingScans: context.board.list<TrackingScan>('tracking_scan'),
    cards: options?.workspace
      ? (cachedWorkspaceCards(context.board, deferDetails) as Card[])
      : context.board.list<Card>('card'),
    roles: context.board.list<Role>('role'),
    skills: context.skills(),
    starterSkillErrors: context.starterSkillErrors,
    skillProposals: context.board.list<SkillProposal>('skill_proposal'),
    runs: options?.workspace
      ? (workspaceRuns(context.board, deferDetails) as Run[])
      : fullRuns(context),
    approvals: options?.workspace
      ? (workspaceApprovals(context.board) as Approval[])
      : context.board.list<Approval>('approval').reverse(),
    computerApprovals: options?.workspace
      ? (workspaceComputerApprovals(context.board) as ComputerApproval[])
      : context.board.list<ComputerApproval>('computer_approval').reverse(),
    events: options?.workspace
      ? workspaceEvents(context.board, deferDetails)
      : context.board.events(),
    profileProposals: context.board.list('profile_proposal'),
    profile,
    profileOrganization: context.profileOrganization.get(),
    runtimes: context.runtimes.map((runtime) => ({
      ...runtime,
      usageLimit: context.runtimeMaintenance.limit(runtime.id),
    })),
    runtimeMaintenance: context.runtimeMaintenance.current(),
    dataDirectory: context.directory,
    demoAvailable: context.dev && !context.board.list<Card>('card').some((c) => c.sample),
    ...(options?.workspace
      ? {
          workspace: true as const,
          ...(cachedWorkspaceMessages(context.board) as WorkspaceMessages),
        }
      : { messages: context.board.list<ChatMessage>('message') }),
    streamingMessages: [...context.streamingMessages.values()],
    activityRuns: activityRuns(context),
    proposals: context.board.list<RoleProposal>('proposal'),
    pipelineReviews: context.board.list<PipelineReview>('pipeline_review').reverse(),
    tasks: deferDetails
      ? (cachedWorkspaceTasks(context.board) as AgentTask[])
      : context.board.list<AgentTask>('task'),
    delegationRounds:
      context.board.list<import('@pitchcrew/core').DelegationRound>('delegation_round'),
    routines: routines(context),
    connectors: context.connectors.status(),
  };
  // Derived from the approvals collected above, after all board reads.
  const artifacts = snapshot.approvals.flatMap((approval) =>
    approval.compact ? [] : (approval.artifacts ?? []),
  );
  return { ...snapshot, artifactPages: await artifactPages(artifacts) };
};
export const close = async (context: CrewContext): Promise<void> => {
  context.closing = true;
  clearInterval(context.schedulerTimer);
  context.modelController.abort();
  context.jobSources.close();
  for (const run of runsWithStatus(context.board, ['running']).filter((r) => r.threadId)) {
    const queue = ensureQueue(context, run.threadId!, run.rootRunId);
    if (!queue.id.startsWith('routine:'))
      patchQueue(context, queue.id, {
        paused: true,
        pauseKind: 'interrupted',
        reason: 'Interrupted when the daemon stopped. Retry or skip this request.',
      });
  }
  for (const controller of context.controllers.values()) controller.abort();
  await Promise.allSettled([context.runtimeAuth.close(), context.runtimeSetup.close()]);
  await Promise.allSettled([
    ...context.modelRequests.values(),
    context.skillUpdateChecks.close(),
    context.runtimeMaintenance.close(),
    // Version checks end within their own timeout; their results are dropped once closing.
    ...(context.runtimeCheck ? [context.runtimeCheck] : []),
    ...(context.starterRequest ? [context.starterRequest] : []),
  ]);
  await context.connectors.close();
  await context.computer.close();
  for (
    let i = 0;
    i < 100 && (context.controllers.size || context.draining || context.scheduling);
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 25));
  if (context.controllers.size || context.draining || context.scheduling)
    throw new Error('Some runs did not stop in time.');
  context.board.close();
};
