import { needsFirstDraftBrief, workflowContextProblem } from './workflow-context.ts';
import {
  workflowSeat,
  type AgentTask,
  type Card,
  type Conversation,
  type Role,
  type WorkQueue,
} from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { requestProblem } from './requests.ts';
import { activeQueues, queueRequests, queueWaiting, taskLane } from './state.ts';
import { taskParentReady } from '../delegation-rounds.ts';
import { findEntity, tasksWithStatus } from './queries.ts';

/** A conversation tombstone counts as missing, as in `list('conversation')`. */
const openThread = (context: CrewContext, id: string): Conversation | undefined => {
  const item = findEntity<Conversation>(context, 'conversation', id);
  return item?.deletedAt == null ? item : undefined;
};

const followUpReady = (context: CrewContext, task: AgentTask, roles: Map<string, Role>) => {
  const role = roles.get(task.roleId);
  if (!role || !context.taskPermissionsAllow(task)) return false;
  const config =
    task.mode === 'workflow'
      ? role
      : { ...role, ...openThread(context, task.threadId)?.configurations[task.roleId] };
  const ready =
    task.status === 'queued' &&
    taskParentReady(context, task) &&
    role.enabled &&
    !role.retiredAt &&
    !context.configuring.has(role.id) &&
    !context.runtimeMaintenance.held(config) &&
    context.runtimes.some((r) => r.id === config?.runtime && r.available);
  if (!ready) return false;
  if (task.mode !== 'workflow' || !task.cardId) return true;
  const card = context.board.get<Card>('card', task.cardId);
  const prepare = workflowSeat(role) === 'writer' && needsFirstDraftBrief(card);
  return !workflowContextProblem(role, card, context.runtimes, prepare);
};

/** Keep an admitted action together; otherwise serve the oldest ready queue. */
export const queueMayStart = async (
  context: CrewContext,
  id: string,
  root: string,
): Promise<boolean> => {
  const active = activeQueues(context);
  if (active.get(id)?.has(root)) return true;
  const roles = new Map(context.board.list<Role>('role').map((role) => [role.id, role]));
  // A task's lane derives from its card, thread and root, which never change.
  const followUps = new Map<string, AgentTask[]>();
  for (const task of tasksWithStatus(context, ['queued'])) {
    const lane = taskLane(context, task);
    const tasks = followUps.get(lane);
    if (tasks) tasks.push(task);
    else followUps.set(lane, [task]);
  }
  for (const queue of context.board
    .list<WorkQueue>('work_queue')
    .sort((a, b) => a.order - b.order)) {
    if (
      active.has(queue.id) ||
      queue.paused ||
      queueWaiting(context, queue.id) ||
      queue.id.startsWith('routine:')
    )
      continue;
    const head = queueRequests(context, queue.id)[0];
    const readyRequest =
      head?.deliveries.some((d) => d.status === 'queued') && !(await requestProblem(context, head));
    // Evaluated live after the await above, against only this lane's follow-ups.
    const readyFollowUp = followUps
      .get(queue.id)
      ?.some((task) => followUpReady(context, task, roles));
    if (readyRequest || readyFollowUp) return queue.id === id;
  }
  return true;
};
