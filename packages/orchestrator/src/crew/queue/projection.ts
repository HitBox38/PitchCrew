import {
  taskLifecycle,
  type Card,
  type ChatRequest,
  type Conversation,
  type WorkQueue,
  type WorkspaceQueue,
} from '@pitchcrew/core';
import { fixedRead } from '@pitchcrew/board';
import type { CrewContext } from '../types.ts';
import { activeRuns, tasksWithStatus } from './queries.ts';
import { taskAwaitsRecovery } from '../delegation-rounds.ts';
import { queueRuntimeHold } from './runtime-limits.ts';
import {
  activeQueues,
  concurrency,
  queueRequestsByLane,
  queueWaiting,
  runLane,
  taskLane,
} from './state.ts';

// Queue rows need only a job's title; full cards carry large assessments and source text. Which
// jobs exist comes from the key column alone, and a title is read only for a lane that is shown.
const cardIds = fixedRead(`SELECT id FROM entities WHERE kind='card'`);
const cardTitle = fixedRead(`SELECT json_extract(json,'$.company') AS company,
  json_extract(json,'$.title') AS title FROM entities WHERE kind='card' AND id = ?`);

export const workspaceQueue = (context: CrewContext): WorkspaceQueue => {
  const active = activeQueues(context);
  const cards = new Set(
    (cardIds(context.board.db).all() as Pick<Card, 'id'>[]).map((card) => card.id),
  );
  const conversations = context.board.list<Conversation>('conversation');
  const workQueues = context.board.list<WorkQueue>('work_queue');
  const runs = activeRuns(context);
  const tasks = tasksWithStatus(context, [
    ...taskLifecycle.groups.live,
    ...(workQueues.some((queue) => queue.paused) ? ['failed' as const] : []),
  ]);
  const runLanes = new Map(runs.map((run) => [run, runLane(context, run)]));
  const taskLanes = new Map(tasks.map((task) => [task, taskLane(context, task)]));
  let requestsByLane: Map<string, ChatRequest[]> | undefined;
  const queues = workQueues
    .flatMap((queue) => {
      if (queue.id.startsWith('routine:')) return [];
      if (
        queue.cardId
          ? !cards.has(queue.cardId)
          : !conversations.some((c) => c.id === queue.threadId)
      )
        return [];
      requestsByLane ??= queueRequestsByLane(context);
      const requests = requestsByLane.get(queue.id) ?? [];
      const relatedRuns = runs.filter(
        (r) =>
          (r.status === 'running' || context.controllers.has(r.id)) && runLanes.get(r) === queue.id,
      );
      const relatedTasks = tasks.filter(
        (t) =>
          (taskLifecycle.is('live', t.status) ||
            (queue.paused && taskAwaitsRecovery(context, t))) &&
          taskLanes.get(t) === queue.id,
      );
      if (!requests.length && !relatedRuns.length && !relatedTasks.length) return [];
      // Read apart from the IDs above, so a job another connection just deleted is skipped.
      const card = queue.cardId
        ? (cardTitle(context.board.db).get(queue.cardId) as
            | Pick<Card, 'company' | 'title'>
            | undefined)
        : undefined;
      if (queue.cardId && !card) return [];
      // A parked follow-up can still need an answer after all runnable job work has finished.
      const waiting =
        queueWaiting(context, queue.id) ||
        (!requests.length && relatedTasks.every((task) => task.status === 'waiting'));
      const hold =
        queue.pauseKind === 'limit'
          ? queueRuntimeHold(context, queue, { requests, tasks: relatedTasks })
          : undefined;
      const checkingRuntimes =
        context.runtimesPending && !relatedRuns.length && !waiting && !queue.paused;
      // Drains wait for the first runtime check after startup; a saved reason may be stale.
      const reason =
        (checkingRuntimes ? 'Checking runtimes…' : '') ||
        hold?.limit.detail ||
        queue.reason ||
        relatedTasks.find((task) => task.status === 'queued' && task.error)?.error ||
        '';
      const state = relatedRuns.length
        ? ('running' as const)
        : waiting
          ? ('waiting' as const)
          : queue.paused
            ? ('paused' as const)
            : reason
              ? ('blocked' as const)
              : ('ready' as const);
      return [
        {
          ...queue,
          ...(hold && {
            runtimeHold: {
              runtime: hold.limit.runtime,
              roleId: hold.roleId,
              conversationOverrideId: hold.conversationOverrideId,
            },
          }),
          reason,
          title: card
            ? `${card.company}: ${card.title}`
            : conversations.find((c) => c.id === queue.threadId)!.title,
          state,
          holdsSlot: active.has(queue.id),
          checkingRuntimes,
          requests,
          runs: relatedRuns,
          tasks: relatedTasks,
        },
      ];
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return {
    concurrency: concurrency(context),
    active: active.size,
    background: [...active.keys()].filter((id) => id.startsWith('routine:')).length,
    queues,
  };
};
