import { deliveryLifecycle, type AgentTask, type ChatRequest, type Run } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';

// Look up persisted running rows by status and live controllers by primary key. IN also
// coalesces a running row whose controller owns it, keeping terminal cleanup in the active set.
const activeRunPositions = `SELECT rowid FROM entities
    WHERE kind='run' AND json_extract(json,'$.status')='running'
  UNION ALL SELECT rowid FROM entities WHERE kind='run' AND id IN (SELECT value FROM json_each(?))`;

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
  const row = context.board.db
    .prepare('SELECT json FROM entities WHERE kind=? AND id=?')
    .get(kind, id) as { json: string } | undefined;
  return row ? (JSON.parse(row.json) as T) : undefined;
};

/** Only sibling delegates may share this card. Runs without an associated task also block. */
export const cardBusyFor = (context: CrewContext, task: AgentTask): boolean => {
  if (!task.cardId) return false;
  const active = context.board.db
    .prepare(
      `SELECT json_extract(json,'$.taskId') AS taskId FROM entities
       WHERE rowid IN (${activeRunPositions}) AND json_extract(json,'$.cardId')=?`,
    )
    .all(JSON.stringify([...context.controllers.keys()]), task.cardId) as {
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
