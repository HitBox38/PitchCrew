import { needsFirstDraftBrief, workflowContextProblem } from './workflow-context.ts';
import {
  workflowSeat,
  type Card,
  type Conversation,
  type Role,
  type WorkQueue,
} from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { requestProblem } from './requests.ts';
import { activeQueues, queueRequests, queueWaiting, taskLane } from './state.ts';
import { taskParentReady } from '../delegation-rounds.ts';
import { tasksWithStatus } from './queries.ts';

/** Keep an admitted action together; otherwise serve the oldest ready queue. */
export const queueMayStart = async (
  context: CrewContext,
  id: string,
  root: string,
): Promise<boolean> => {
  const active = activeQueues(context);
  if (active.get(id)?.has(root)) return true;
  const roles = context.board.list<Role>('role');
  const tasks = tasksWithStatus(context, ['queued']);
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
    const readyFollowUp = tasks.some((task) => {
      const role = roles.find((r) => r.id === task.roleId);
      if (!role || !context.taskPermissionsAllow(task)) return false;
      const thread = context.board
        .list<Conversation>('conversation')
        .find((c) => c.id === task.threadId);
      const config =
        task.mode === 'workflow' ? role : { ...role, ...thread?.configurations[task.roleId] };
      const ready =
        task.status === 'queued' &&
        taskLane(context, task) === queue.id &&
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
      return !workflowContextProblem(role, card, prepare);
    });
    if (readyRequest || readyFollowUp) return queue.id === id;
  }
  return true;
};
