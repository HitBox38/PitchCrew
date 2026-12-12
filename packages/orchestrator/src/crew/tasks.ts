import { holdLimitedRun, releaseRuntimeLimits } from './queue/runtime-limits.ts';
import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import { extractApplicationContext } from './application-context/extraction.ts';
import { needsFirstDraftBrief, workflowContextProblem } from './queue/workflow-context.ts';
import { queueMayStart } from './queue/dispatch.ts';
import { reportDrainFailure } from './queue/drain-failure.ts';
import { cardBusyFor, hasWorkflowSkipNotice } from './queue/queries.ts';
import { patchQueue, taskLane } from './queue/state.ts';
import { launchProblem, QueueBusyError } from './queue/admission.ts';
import {
  assertSubmitterExport,
  assertSubmitterQueueable,
  SubmitterExportRequiredError,
} from './queue/submitter.ts';
import { RuntimeHeldError } from '../runtime-maintenance/availability.ts';
import { waitingOnUser } from './user-input/lifecycle.ts';
import {
  agentDm,
  canReadConversation,
  relatedConversation,
  conversation,
} from './conversations.ts';
import { drainConversationQueue } from './conversation-queue.ts';
import { collectionPrompt, refreshRound, roundOf, taskParentReady } from './delegation-rounds.ts';
import { requireRole } from './roles.ts';
import { startTaskRun } from './task-start.ts';
import {
  runLifecycle,
  defaultCapabilities,
  isRetiredRuntime,
  retiredRuntimeMessage,
  workflowSeat,
  type AgentTask,
  type Card,
  type Role,
  type RoleId,
  type Run,
  type Routine,
} from '@pitchcrew/core';
import { findRunAdmission, tasksWithStatus } from '@pitchcrew/board';
import { randomUUID } from 'node:crypto';
import type { CrewContext } from './types.ts';
import { StaleWorkflowError, checkQueuedWorkflow } from './workflow-state.ts';

export const enqueue = (
  context: CrewContext,
  capability: { runId: string; cardId: string | null; roleId: RoleId },
  roleId: RoleId,
  mode: AgentTask['mode'],
  content: string,
  trigger: AgentTask['trigger'],
  conversationId?: string,
): AgentTask => {
  const parent = context.board.get<Run>('run', capability.runId);
  const rootRunId = parent.rootRunId ?? parent.id;
  const role = requireRole(context, roleId);
  if (!role.enabled) throw new Error('The target role is paused.');
  if (isRetiredRuntime(role.runtime)) throw new Error(retiredRuntimeMessage(role.runtime));
  if (!context.runtimes.find((r) => r.id === role.runtime)?.available)
    throw new Error('The target runtime is not available.');
  if (mode === 'workflow' && !capability.cardId)
    throw new Error('Attach a job before invoking a workflow.');
  assertSubmitterQueueable(context, roleId, capability.cardId);
  const queuedCardState =
    mode === 'workflow' && capability.cardId && workflowSeat(role) === 'writer'
      ? context.board.get<Card>('card', capability.cardId).state
      : undefined;
  const task: AgentTask = {
    ...(queuedCardState ? { queuedCardState } : {}),
    id: randomUUID(),
    parentRunId: parent.id,
    rootRunId,
    roleId,
    cardId: capability.cardId,
    mode,
    trigger,
    threadId:
      conversationId ??
      (mode === 'workflow'
        ? relatedConversation(
            context,
            'application',
            capability.cardId!,
            roleId,
            capability.cardId,
            'Application work',
          ).id
        : agentDm(context, capability.roleId, roleId, capability.cardId, parent.threadId).id),
    content,
    status: 'queued',
    runId: null,
    error: '',
    createdAt: new Date().toISOString(),
  };
  context.board.record(
    'task',
    task,
    capability.roleId,
    `${capability.roleId} queued ${roleId} ${mode}`,
  );
  context.addMessage(
    task.threadId,
    capability.roleId,
    roleId,
    content,
    capability.cardId,
    parent.id,
  );
  // Children start after their parent finishes, so a self-invocation never shares a session.
  return task;
};
export const finishTask = (context: CrewContext, run: Run): void => {
  const finished = context.board.get<Run>('run', run.id);
  if (run.routineId) {
    const routine = context.board.get<Routine>('routine', run.routineId);
    context.board.record(
      'routine',
      {
        ...routine,
        error: ['completed', 'waiting'].includes(finished.status) ? '' : finished.message,
      },
      run.roleId,
      `Routine ${finished.status}: ${routine.name}`,
    );
  }
  if (finished.runtimeLimit) holdLimitedRun(context, finished);
  if (run.taskId) {
    const task = context.board.get<AgentTask>('task', run.taskId);
    context.board.record(
      'task',
      {
        ...task,
        ...(finished.runtimeLimit ? { runId: null } : {}),
        status:
          task.status === 'cancelled'
            ? 'cancelled'
            : finished.runtimeLimit
              ? 'queued'
              : finished.status === 'waiting'
                ? 'waiting'
                : finished.status === 'completed'
                  ? 'completed'
                  : finished.status === 'cancelled'
                    ? 'cancelled'
                    : 'failed',
        error: ['completed', 'waiting'].includes(finished.status) ? '' : finished.message,
      },
      run.roleId,
      `${run.roleId} ${finished.status} a crew task`,
    );
    if (task.roundId) refreshRound(context, task.roundId);
  }
  if (
    run.mode === 'workflow' &&
    run.purpose !== 'source-extraction' &&
    finished.status !== 'waiting'
  )
    context.addMessage(
      run.threadId ?? 'crew',
      run.roleId,
      'crew',
      workflowResultMessage(context, finished),
      run.cardId,
      run.id,
    );
};
export const taskPermissionsAllow = (context: CrewContext, task: AgentTask): boolean => {
  const parent = findRunAdmission(context.board, task.parentRunId);
  // A user-initiated round carries the user's own authority; only conversation access is rechecked.
  if (!parent) return !!task.roundId && canReadConversation(context, task.roleId, task.threadId);
  const source = context.board.get<Role>('role', parent.roleId);
  const permissions = source.capabilities ?? defaultCapabilities;
  return (
    canReadConversation(context, task.roleId, task.threadId) &&
    source.enabled &&
    !source.retiredAt &&
    permissions[task.trigger === 'message' ? 'messageAgents' : 'invokeAgents'] &&
    (task.mode !== 'workflow' || permissions.manageWorkflow)
  );
};
export const drainTasks = async (context: CrewContext): Promise<void> => {
  if (context.closing || context.initializing || context.runtimesPending) return;
  if (context.draining) {
    context.drainAgain = true;
    return;
  }
  context.draining = true;
  try {
    releaseRuntimeLimits(context);
    for (const task of tasksWithStatus(context.board, ['queued'])) {
      if (context.closing) break;
      const parent = findRunAdmission(context.board, task.parentRunId);
      if (
        runLifecycle.is('live', parent?.status ?? 'completed') ||
        waitingOnUser(context, task.threadId, task.roleId)
      )
        continue;
      if (parent ? parent.status !== 'completed' : !task.roundId) {
        context.board.record(
          'task',
          { ...task, status: 'cancelled', error: 'The parent run did not complete.' },
          'system',
          'Cancelled crew follow-up',
        );
        if (task.roundId) refreshRound(context, task.roundId);
        continue;
      }
      if (!context.taskPermissionsAllow(task)) {
        context.board.record(
          'task',
          { ...task, status: 'cancelled', error: 'The originating role’s capabilities changed.' },
          'system',
          'Cancelled crew follow-up after settings change',
        );
        if (task.roundId) refreshRound(context, task.roundId);
        continue;
      }
      if (task.roundId && !taskParentReady(context, task)) continue;
      if (cardBusyFor(context, task)) continue;
      const taskRole = requireRole(context, task.roleId);
      const taskConfig =
        task.mode === 'workflow'
          ? taskRole
          : { ...taskRole, ...conversation(context, task.threadId).configurations[task.roleId] };
      if (isRetiredRuntime(taskConfig.runtime)) {
        const reason = retiredRuntimeMessage(taskConfig.runtime);
        context.queueChains.delete(taskLane(context, task));
        if (task.error !== reason)
          context.board.record(
            'task',
            { ...task, error: reason },
            'system',
            'Held crew follow-up for retired runtime',
          );
        continue;
      }
      if (context.runtimeMaintenance.held(taskConfig)) {
        context.queueChains.delete(taskLane(context, task));
        continue;
      }
      if (
        launchProblem(context, {
          cardId: task.cardId,
          threadId: task.threadId,
          roleId: task.roleId,
          rootRunId: task.rootRunId,
        })
      )
        continue;
      const card =
        task.mode === 'workflow' && task.cardId
          ? context.board.get<Card>('card', task.cardId)
          : undefined;
      try {
        if (card) checkQueuedWorkflow(context, taskRole, card, task);
        const prepare = card && workflowSeat(taskRole) === 'writer' && needsFirstDraftBrief(card);
        const prerequisite = card
          ? workflowContextProblem(taskRole, card, context.runtimes, prepare)
          : '';
        if (prerequisite) {
          context.queueChains.delete(taskLane(context, task));
          if (task.error !== prerequisite)
            context.board.record(
              'task',
              { ...task, error: prerequisite },
              'system',
              'Held crew follow-up for unmet prerequisite',
            );
          continue;
        }
        if (!(await queueMayStart(context, taskLane(context, task), task.rootRunId))) continue;
        // Admission awaited: Stop, deletion or retirement may have cancelled this follow-up.
        const queued = context.board.get<AgentTask>('task', task.id);
        if (queued.status !== 'queued' || cardBusyFor(context, queued)) continue;
        assertSubmitterExport(context, queued.roleId, queued.cardId);
        if (queued.mode === 'workflow' && queued.cardId)
          checkQueuedWorkflow(
            context,
            requireRole(context, queued.roleId),
            context.board.get<Card>('card', queued.cardId),
            queued,
          );
        const launch = task.roundPart === 'collection' ? collectionTask(context, queued) : queued;
        if (prepare) {
          await extractApplicationContext(context, launch.cardId!, launch.roleId, {
            threadId: launch.threadId,
            rootRunId: launch.rootRunId,
            taskId: launch.id,
          });
          continue;
        }
        const run =
          launch.mode === 'workflow'
            ? await context.startRun(launch.cardId!, launch.roleId, launch)
            : await context.startChatRun(
                launch.roleId,
                launch.content,
                launch.cardId,
                launch.threadId,
                launch,
              );
        // The launch marked the task running when it saved the run (`startTaskRun`), and a fast
        // turn may already have settled it, so a stale copy is never written back here.
        startTaskRun(context, run);
        // Stopped while the launch awaited: the run began for a cancelled follow-up, so end it.
        if (context.board.get<AgentTask>('task', task.id).status === 'cancelled')
          context.controllers.get(run.id)?.abort();
      } catch (error) {
        if (
          error instanceof RuntimeHeldError ||
          error instanceof RuntimeLimitError ||
          error instanceof QueueBusyError
        )
          continue;
        const latest = context.board.get<AgentTask>('task', task.id);
        if (latest.status === 'cancelled') continue;
        if (error instanceof StaleWorkflowError || error instanceof SubmitterExportRequiredError) {
          skipTask(context, latest, error.message, error instanceof StaleWorkflowError);
          continue;
        }
        const message = error instanceof Error ? error.message : 'Could not start crew task.';
        context.board.record(
          'task',
          { ...latest, status: 'failed', error: message },
          'system',
          message,
        );
        if (task.roundId) refreshRound(context, task.roundId);
        const queueId = taskLane(context, task);
        // A failed delegate becomes a result for the lead; it does not pause the queue.
        if (!queueId.startsWith('routine:') && task.roundPart !== 'delegate')
          patchQueue(context, queueId, {
            paused: true,
            pauseKind: 'failed',
            reason: message,
          });
        context.addMessage(
          task.threadId,
          'system',
          task.roleId,
          message,
          task.cardId,
          task.parentRunId,
        );
      }
    }
  } catch (error) {
    reportDrainFailure(context, 'crew follow-ups', error);
  } finally {
    context.draining = false;
    void drainConversationQueue(context);
    if (context.drainAgain) {
      context.drainAgain = false;
      void context.drainTasks();
    }
  }
};

/** Finish inapplicable follow-ups so later work on the job can continue. */
const skipTask = (
  context: CrewContext,
  task: AgentTask,
  message: string,
  staleWorkflow: boolean,
): void => {
  context.board.record('task', { ...task, status: 'cancelled', error: message }, 'system', message);
  if (task.roundId) refreshRound(context, task.roundId);
  if (staleWorkflow && hasWorkflowSkipNotice(context, task, message)) return;
  context.addMessage(task.threadId, 'system', task.roleId, message, task.cardId, task.parentRunId);
};

/** Fill the collection turn's prompt from the settled delegate results just before it starts. */
const collectionTask = (context: CrewContext, task: AgentTask): AgentTask => {
  const round = roundOf(context, task);
  if (!round) return task;
  const filled = { ...task, content: collectionPrompt(context, round) };
  context.board.record('task', filled, 'system', 'Prepared the collection turn');
  return filled;
};
const workflowResultMessage = (context: CrewContext, run: Run): string => {
  if (run.status !== 'completed' || !run.cardId) return run.message;
  const card = context.board.get<import('@pitchcrew/core').Card>('card', run.cardId);
  if (run.purpose === 'packet-evaluation' && card.packetFit)
    return `I reevaluated the complete packet: ${card.packetFit.score}/100 packet match and ${card.fit}/100 candidate fit. ${card.packetFit.reasons.slice(0, 3).join(' ')} Open the job for the saved assessment.`;
  const role = requireRole(context, run.roleId);
  const seat = run.purpose === 'application-draft' ? 'writer' : (role.workflow ?? role.id);
  if (seat === 'scout')
    return `I assessed job fit${card.fit === null ? '' : `: ${card.fit}/100`}. ${card.feedback.slice(0, 3).join(' ')} Open the job for the saved assessment.`;
  if (seat === 'writer')
    return 'I saved an application packet. It is ready for review; open the job to read the draft.';
  return `I ${card.state === 'agreed' ? 'approved the packet' : 'requested changes'}. ${card.feedback.slice(0, 3).join(' ')} Open the job for the saved review.`;
};
