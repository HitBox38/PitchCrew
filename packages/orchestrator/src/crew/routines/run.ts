import {
  isRetiredRuntime,
  retiredRuntimeMessage,
  runLifecycle,
  taskLifecycle,
  type Card,
  type ChatRequest,
  type Role,
  type Routine,
  type Run,
} from '@pitchcrew/core';
import { runsWithStatus, tasksWithStatus } from '@pitchcrew/board';
import { randomUUID } from 'node:crypto';
import { assertProfileReady } from '../../profile-sources/mutation.ts';
import { drainConversationQueue, saveRequest } from '../conversation-queue.ts';
import { conversations, relatedConversation } from '../conversations.ts';
import { launchProblem } from '../queue/admission.ts';
import { findEntity, unsettledChatRequests } from '../queue/queries.ts';
import { nextRequestOrder } from '../queue/state.ts';
import { assertSubmitterExport, submitterJobPaused } from '../queue/submitter.ts';
import type { CrewContext } from '../types.ts';

export interface RunRoutineResult {
  routine: Routine;
  status: 'started' | 'queued';
  runId: string | null;
  requestId: string | null;
}

const startingRoutines = new WeakMap<CrewContext, Set<string>>();

const startingSet = (context: CrewContext) => {
  let set = startingRoutines.get(context);
  if (!set) {
    set = new Set();
    startingRoutines.set(context, set);
  }
  return set;
};

export const isRoutineStarting = (context: CrewContext, id: string): boolean =>
  startingRoutines.get(context)?.has(id) ?? false;

const validateRoutineRun = (context: CrewContext, id: string): { routine: Routine; role: Role } => {
  if (context.closing) throw new Error('The daemon is stopping.');
  if (context.initializing) throw new Error('Pitchcrew is still starting. Try again in a moment.');
  if (context.runtimesPending) throw new Error('Checking runtimes. Try again in a moment.');
  assertProfileReady(context);
  if (context.profileWriting) throw new Error('Wait for the profile update to finish.');
  const routine = context.board.get<Routine>('routine', id);
  if (routine.deletedAt) throw new Error('This routine was deleted.');
  if (routine.cardId && !findEntity<Card>(context, 'card', routine.cardId))
    throw new Error('This routine’s job was removed. Edit the routine to choose another job.');
  if (routine.conversationId) {
    const target = conversations(context).find((item) => item.id === routine.conversationId);
    if (
      !target ||
      !target.participants.includes(routine.roleId) ||
      target.cardId !== routine.cardId ||
      ['history', 'agent_dm'].includes(target.kind)
    )
      throw new Error(
        'This routine’s conversation is no longer available. Edit the routine to choose another one.',
      );
  }
  const role = context.board.get<Role>('role', routine.roleId);
  if (role.retiredAt)
    throw new Error(`${role.name} is retired. Restore the agent or edit this routine.`);
  if (!role.enabled) throw new Error(`Enable ${role.name} in Crew first.`);
  if (context.configuring.has(role.id)) throw new Error('Wait for this role’s settings update.');
  if (isRetiredRuntime(role.runtime)) throw new Error(retiredRuntimeMessage(role.runtime));
  if (!context.runtimes.some((runtime) => runtime.id === role.runtime && runtime.available))
    throw new Error('This runtime is not installed. Check Crew settings.');
  if (unsettledChatRequests(context).some((request) => request.routine?.routineId === routine.id))
    throw new Error('This routine is already queued.');
  if (
    runsWithStatus(context.board, runLifecycle.groups.live).some(
      (run) =>
        run.routineId === routine.id || (routine.lastRunId && run.rootRunId === routine.lastRunId),
    )
  )
    throw new Error('This routine is already running.');
  if (
    routine.lastRunId &&
    tasksWithStatus(context.board, taskLifecycle.groups.live).some(
      (task) => task.rootRunId === routine.lastRunId,
    )
  )
    throw new Error('This routine still has active follow-up work.');
  if (role.id === 'submitter' && submitterJobPaused(context, routine.cardId))
    throw new Error('Resume this job’s queue before handing work to Submitter.');
  assertSubmitterExport(context, role.id, routine.cardId);
  return { routine, role };
};

const existingRoutineThread = (context: CrewContext, routine: Routine): string | undefined =>
  routine.conversationId ??
  conversations(context).find(
    (item) =>
      item.kind === 'routine' && item.routineId === routine.id && item.cardId === routine.cardId,
  )?.id;

/**
 * Starts or queues one on-demand run of a saved routine without changing its enabled state or
 * advancing its recurring schedule (except closing `nextRunAt` if `maxRuns` is reached).
 */
export const runRoutine = async (
  context: CrewContext,
  id: string,
  now = new Date(),
): Promise<RunRoutineResult> => {
  const starting = startingSet(context);
  if (starting.has(id)) throw new Error('This routine is already starting.');
  starting.add(id);
  try {
    const initial = validateRoutineRun(context, id);
    await context.runtimeMaintenance.refreshOnRetry(initial.role);
    const { routine, role } = validateRoutineRun(context, id);
    const nowIso = now.toISOString();
    const nextCount = routine.runCount + 1;
    const nextRunAt = routine.maxRuns && nextCount >= routine.maxRuns ? null : routine.nextRunAt;

    if (routine.cardId) {
      const threadId =
        routine.conversationId ??
        relatedConversation(context, 'routine', routine.id, role.id, routine.cardId, routine.name)
          .id;
      const request: ChatRequest = {
        id: randomUUID(),
        messageId: randomUUID(),
        threadId,
        content: routine.content,
        attachments: [],
        createdAt: nowIso,
        order: nextRequestOrder(context, 'queue'),
        routine: { routineId: routine.id, scheduledFor: nowIso, manual: true },
        deliveries: [{ roleId: role.id, status: 'queued', runId: null, error: '' }],
      };
      context.board.db.transaction(() => {
        context.board.record(
          'routine',
          {
            ...routine,
            runCount: nextCount,
            nextRunAt,
            lastScheduledAt: nowIso,
            error: '',
            updatedAt: nowIso,
          },
          'user',
          `Ran routine: ${routine.name}`,
        );
        context.addMessage(
          threadId,
          'system',
          role.id,
          `Routine run: ${routine.content}`,
          routine.cardId,
          null,
          request.messageId,
          undefined,
          undefined,
          undefined,
          false,
        );
        saveRequest(context, request, false);
      })();
      context.publishChat(true);
      await drainConversationQueue(context);
      const latestRoutine = context.board.get<Routine>('routine', routine.id);
      const latestRequest = context.board.get<ChatRequest>('chat_request', request.id);
      const runId =
        latestRequest.deliveries.find((entry) => entry.roleId === role.id)?.runId ?? null;
      return {
        routine: latestRoutine,
        status: runId ? 'started' : 'queued',
        runId,
        requestId: latestRequest.id,
      };
    }

    const problem = launchProblem(context, {
      cardId: null,
      threadId: existingRoutineThread(context, routine) ?? `routine:${routine.id}`,
      roleId: role.id,
      routineId: routine.id,
    });
    if (problem) throw new Error(problem);
    const threadId =
      routine.conversationId ??
      relatedConversation(context, 'routine', routine.id, role.id, null, routine.name).id;
    const run = await context.startChatRun(role.id, routine.content, null, threadId, undefined, {
      routineId: routine.id,
      scheduledFor: nowIso,
      manual: true,
    });
    const latest = context.board.get<Routine>('routine', routine.id);
    const currentRun = context.board.get<Run>('run', run.id);
    const runCount = latest.runCount + 1;
    const updated: Routine = {
      ...latest,
      runCount,
      nextRunAt: latest.maxRuns && runCount >= latest.maxRuns ? null : latest.nextRunAt,
      lastRunId: run.id,
      lastScheduledAt: nowIso,
      error:
        currentRun.status === 'failed' || currentRun.status === 'cancelled'
          ? currentRun.message
          : '',
      updatedAt: nowIso,
    };
    context.board.record('routine', updated, 'user', `Ran routine: ${latest.name}`);
    return {
      routine: updated,
      status: 'started',
      runId: run.id,
      requestId: null,
    };
  } finally {
    starting.delete(id);
  }
};
