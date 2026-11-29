import type { Conversation, Role, Run, WorkQueue } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { tasksWithStatus } from './queries.ts';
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

export const queueLimitReason = (context: CrewContext, queue: WorkQueue): string => {
  const roles = context.board.list<Role>('role');
  const threads = context.board.list<Conversation>('conversation');
  const configurations: Array<{ roleId: string; threadId: string; workflow: boolean }> = [];
  for (const task of tasksWithStatus(context, ['queued']))
    if (task.status === 'queued' && taskLane(context, task) === queue.id)
      configurations.push({
        roleId: task.roleId,
        threadId: task.threadId,
        workflow: task.mode === 'workflow',
      });
  for (const request of queueRequests(context, queue.id))
    for (const delivery of request.deliveries)
      if (delivery.status === 'queued')
        configurations.push({
          roleId: delivery.roleId,
          threadId: request.threadId,
          workflow: request.mode === 'workflow' || !!request.boardAction || !!request.routine,
        });
  if (!configurations.length && queue.limitRoleId)
    configurations.push({ roleId: queue.limitRoleId, threadId: queue.threadId, workflow: true });
  for (const entry of configurations) {
    const role = roles.find((role) => role.id === entry.roleId);
    if (!role) continue;
    const config = entry.workflow
      ? role
      : {
          ...role,
          ...threads.find((thread) => thread.id === entry.threadId)?.configurations[role.id],
        };
    const limit = context.runtimeMaintenance.limit(config.runtime);
    if (limit) return limit.detail;
  }
  return '';
};

/** Only usage-limit pauses are released automatically; user and failure pauses stay intact. */
export const releaseRuntimeLimits = (context: CrewContext) => {
  for (const queue of context.board.list<WorkQueue>('work_queue'))
    if (queue.paused && queue.pauseKind === 'limit' && !queueLimitReason(context, queue))
      patchQueue(context, queue.id, {
        paused: false,
        pauseKind: undefined,
        reason: '',
        limitRoleId: undefined,
        limitThreadId: undefined,
      });
};

export const assertQueueRuntimeReady = (context: CrewContext, queue: WorkQueue) => {
  const reason = queueLimitReason(context, queue);
  if (reason) throw new Error(reason);
};
