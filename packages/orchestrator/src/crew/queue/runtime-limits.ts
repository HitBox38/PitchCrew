import type { Conversation, Role, Run, WorkQueue, WorkQueueView } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { findEntity, tasksWithStatus } from './queries.ts';
import { patchQueue, queueRequests, runLane, taskLane } from './state.ts';

export const holdLimitedRun = (context: CrewContext, run: Run) => {
  if (!run.runtimeLimit || !run.threadId || run.deepReviewId) return;
  const id = runLane(context, run);
  const queue = context.board.list<WorkQueue>('work_queue').find((queue) => queue.id === id);
  if (queue?.paused && queue.pauseKind === 'user') return;
  patchQueue(context, id, {
    paused: true,
    pauseKind: 'limit',
    reason: run.runtimeLimit.detail,
    limitRoleId: run.roleId,
    limitThreadId: run.threadId,
  });
};

export const queueRuntimeHold = (
  context: CrewContext,
  queue: WorkQueue,
  work: Pick<WorkQueueView, 'requests' | 'tasks'> = {
    tasks: tasksWithStatus(context, ['queued']).filter(
      (task) => taskLane(context, task) === queue.id,
    ),
    requests: queueRequests(context, queue.id),
  },
) => {
  const configurations: Array<{ roleId: string; threadId: string; workflow: boolean }> = [];
  for (const task of work.tasks)
    if (task.status === 'queued')
      configurations.push({
        roleId: task.roleId,
        threadId: task.threadId,
        workflow: task.mode === 'workflow',
      });
  for (const request of work.requests)
    for (const delivery of request.deliveries)
      if (delivery.status === 'queued')
        configurations.push({
          roleId: delivery.roleId,
          threadId: request.threadId,
          workflow: request.mode === 'workflow' || !!request.boardAction || !!request.routine,
        });
  if (!configurations.length && queue.limitRoleId)
    configurations.push({ roleId: queue.limitRoleId, threadId: queue.threadId, workflow: true });
  let firstHold: ReturnType<typeof runtimeHoldFor>;
  for (const entry of configurations) {
    const hold = runtimeHoldFor(context, entry);
    if (!hold) continue;
    if (entry.roleId === queue.limitRoleId && entry.threadId === queue.limitThreadId) return hold;
    firstHold ??= hold;
  }
  return firstHold;
};

const runtimeHoldFor = (
  context: CrewContext,
  { roleId, threadId, workflow }: { roleId: string; threadId: string; workflow: boolean },
) => {
  const role = findEntity<Role>(context, 'role', roleId);
  if (!role) return;
  const override = workflow
    ? undefined
    : findEntity<Conversation>(context, 'conversation', threadId)?.configurations[roleId]?.runtime;
  const limit = context.runtimeMaintenance.limit(override ?? role.runtime);
  if (!limit) return;
  return { limit, roleId, conversationOverrideId: override ? threadId : undefined };
};

/** Only usage-limit pauses are released automatically; user and failure pauses stay intact. */
export const releaseRuntimeLimits = (context: CrewContext) => {
  for (const queue of context.board.list<WorkQueue>('work_queue'))
    if (queue.paused && queue.pauseKind === 'limit' && !queueRuntimeHold(context, queue))
      patchQueue(context, queue.id, {
        paused: false,
        pauseKind: undefined,
        reason: '',
        limitRoleId: undefined,
        limitThreadId: undefined,
      });
};

export const assertQueueRuntimeReady = (context: CrewContext, queue: WorkQueue) => {
  const hold = queueRuntimeHold(context, queue);
  if (hold) throw new Error(hold.limit.detail);
};
