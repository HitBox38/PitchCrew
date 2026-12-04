import { deliveryLifecycle, type AgentTask, type ChatRequest, type Run } from '@pitchcrew/core';
import { findStoredEntity, fixedRead, runHeaders } from '@pitchcrew/board';
import type { CrewContext } from '../types.ts';

// Look up persisted running rows by status and live controllers by primary key. IN also
// coalesces a running row whose controller owns it, keeping terminal cleanup in the active set.
const activeRunPositions = `SELECT rowid FROM entities
    WHERE kind='run' AND json_extract(json,'$.status')='running'
  UNION ALL SELECT rowid FROM entities WHERE kind='run' AND id IN (SELECT value FROM json_each(?))`;
const activeCardTasks = fixedRead(
  `SELECT json_extract(json,'$.taskId') AS taskId FROM entities
   WHERE rowid IN (${activeRunPositions}) AND json_extract(json,'$.cardId')=?`,
);

export const activeRuns = (context: CrewContext): Run[] => {
  const rows = context.board.db
    .prepare(`SELECT json FROM entities WHERE rowid IN (${activeRunPositions}) ORDER BY rowid`)
    .all(JSON.stringify([...context.controllers.keys()])) as { json: string }[];
  return rows.map((row) => JSON.parse(row.json) as Run);
};

/** Select lifecycle states in SQLite before deserializing potentially large historical payloads. */
export const tasksWithStatus = (
  context: CrewContext,
  statuses: AgentTask['status'][],
): AgentTask[] => {
  const rows = context.board.db
    .prepare(
      `SELECT rowid AS position,json FROM entities WHERE kind='task'
        AND json_extract(json,'$.status') IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(statuses)) as { position: number; json: string }[];
  // Ordering in SQL can make SQLite choose a whole-kind scan over the status index.
  return rows
    .sort((a, b) => a.position - b.position)
    .map((row) => JSON.parse(row.json) as AgentTask);
};

/** One stored entity by primary key, or undefined; never deserializes the rest of its kind. */
export const findEntity = <T>(
  context: CrewContext,
  kind: string,
  id: string | undefined,
): T | undefined => {
  if (!id) return undefined;
  return findStoredEntity<T>(context.board, kind, id);
};

const workflowSkipNotice = fixedRead(`
  SELECT 1 FROM entities AS notice
  JOIN entities AS parent ON parent.kind = 'run' AND parent.id = json_extract(notice.json, '$.runId')
  WHERE notice.kind = 'message' AND json_extract(notice.json, '$.threadId') = ?
    AND json_extract(notice.json, '$.cardId') IS ?
    AND json_extract(notice.json, '$.from') = 'system'
    AND json_extract(notice.json, '$.to') = ?
    AND json_extract(notice.json, '$.content') = ?
    AND coalesce(json_extract(parent.json, '$.rootRunId'), parent.id) = ?
  LIMIT 1
`);

export const hasWorkflowSkipNotice = (
  context: CrewContext,
  task: AgentTask,
  message: string,
): boolean =>
  !!workflowSkipNotice(context.board.db).get(
    task.threadId,
    task.cardId,
    task.roleId,
    message,
    task.rootRunId,
  );

/** Only sibling delegates may share this card. Runs without an associated task also block. */
export const cardBusyFor = (context: CrewContext, task: AgentTask): boolean => {
  if (!task.cardId) return false;
  const active = activeCardTasks(context.board.db).all(
    JSON.stringify([...context.controllers.keys()]),
    task.cardId,
  ) as {
    taskId: string | null;
  }[];
  return active.some(({ taskId }) => {
    if (task.roundPart !== 'delegate' || !taskId) return true;
    const sibling = findEntity<AgentTask>(context, 'task', taskId);
    return !sibling || sibling.roundId !== task.roundId || sibling.roundPart !== 'delegate';
  });
};

const requestsWithDelivery = (
  context: CrewContext,
  condition: string,
  value: string,
): ChatRequest[] => {
  const rows = context.board.db
    .prepare(
      `SELECT e.json FROM entities e WHERE e.kind='chat_request' AND EXISTS (SELECT 1 FROM json_each(e.json,'$.deliveries') d WHERE ${condition}) ORDER BY e.rowid`,
    )
    .all(value) as { json: string }[];
  return rows.map((row) => JSON.parse(row.json) as ChatRequest);
};

/** Chat requests with a delivery that is not done, in insertion order. */
export const unsettledChatRequests = (context: CrewContext): ChatRequest[] =>
  requestsWithDelivery(
    context,
    "json_extract(d.value,'$.status') NOT IN (SELECT value FROM json_each(?))",
    JSON.stringify(deliveryLifecycle.groups.done),
  );

/** Chat requests with at least one queued delivery, in insertion order. */
export const queuedChatRequests = (context: CrewContext): ChatRequest[] =>
  requestsWithDelivery(context, "json_extract(d.value,'$.status')=?", 'queued');

/**
 * Aborts and clears streaming for every run in the given chains that this daemon still controls
 * or streams, including terminal runs that still own a controller. Runs without either have
 * nothing to stop, so only those IDs are read.
 */
export const abortRunChains = (
  context: CrewContext,
  roots: ReadonlySet<string>,
  effect: (action: () => void) => void = (action) => action(),
): void => {
  const ids = [...context.controllers.keys(), ...context.streamingMessages.keys()];
  for (const run of runHeaders(context.board, ids).values())
    if (roots.has(run.rootRunId ?? run.id))
      effect(() => {
        context.controllers.get(run.id)?.abort();
        context.streamingMessages.delete(run.id);
      });
};
