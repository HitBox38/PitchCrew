import {
  workQueueId,
  requestPending,
  type ChatRequest,
  type Conversation,
  type QueueSettings,
  type WorkQueue,
  type Run,
  type AgentTask,
  type UserInputRequest,
} from '@pitchcrew/core';
import { runHeaders, type Board } from '@pitchcrew/board';
import type { CrewContext } from '../types.ts';
import { taskParentReady } from '../delegation-rounds.ts';
import { pendingProfileEdit } from '../user-input/profile-edit.ts';
import { readDataVersion, readEventHead } from '../board-cursor.ts';
import { activeRuns, findEntity, tasksWithStatus, unsettledChatRequests } from './queries.ts';

export const concurrency = (context: CrewContext): number => {
  return context.board.list<QueueSettings>('queue_settings')[0]?.concurrency ?? 5;
};
export const laneId = (context: CrewContext, threadId: string, rootRunId?: string): string => {
  const item = findEntity<Conversation>(context, 'conversation', threadId);
  return rootRunId
    ? runLane(context, { cardId: item?.cardId ?? null, threadId, rootRunId, id: rootRunId })
    : workQueueId(item?.cardId ?? null, threadId);
};
export const ensureQueue = (
  context: CrewContext,
  threadId: string,
  rootRunId?: string,
): WorkQueue => {
  const id = laneId(context, threadId, rootRunId);
  if (rootRunId) {
    const origin = findEntity<Run>(context, 'run', rootRunId);
    const request = findEntity<ChatRequest>(context, 'chat_request', rootRunId);
    if (id.startsWith('conversation:') || id.startsWith('routine:'))
      threadId = request?.threadId ?? origin?.threadId ?? threadId;
  }
  const stored = findEntity<Conversation>(context, 'conversation', threadId);
  if (stored?.deletedAt) throw new Error('This conversation was deleted.');
  if (!stored) {
    context.board.get('role', threadId);
  }
  const item = stored ?? { cardId: null };

  const previous = findEntity<WorkQueue>(context, 'work_queue', id);
  if (previous) return previous;
  const queue: WorkQueue = {
    id,
    cardId: item.cardId,
    threadId,
    paused: false,
    reason: '',
    order: nextOrder(context),
    updatedAt: new Date().toISOString(),
  };
  context.board.record('work_queue', queue, 'system', 'Created work queue');
  return queue;
};
export const nextOrder = (context: CrewContext): number => {
  return Math.max(
    Date.now(),
    ...context.board.list<WorkQueue>('work_queue').map((q) => q.order + 1),
  );
};
/**
 * A new request's order, read through the order indexes: after every saved order (`queue`, never
 * before now) or before all of them (`interrupt`). Legacy decimal strings count as the numbers
 * `requestOrder` reads them as; other text orders are skipped.
 */
export const nextRequestOrder = (context: CrewContext, intent: 'queue' | 'interrupt'): number => {
  const direction = intent === 'interrupt' ? 'ASC' : 'DESC';
  const bound = context.board.db
    .prepare(
      `SELECT json_extract(json,'$.order') AS position FROM entities
       WHERE kind='chat_request' AND json_type(json,'$.order') IN ('integer','real')
       ORDER BY json_extract(json,'$.order') ${direction} LIMIT 1`,
    )
    .get() as { position: number } | undefined;
  const legacy = (
    context.board.db
      .prepare(
        `SELECT json_extract(json,'$.order') AS position FROM entities
         INDEXED BY entities_chat_request_text_order
         WHERE kind='chat_request' AND json_type(json,'$.order')='text'`,
      )
      .all() as { position: string }[]
  )
    .map((row) => Number(row.position))
    .filter(Number.isFinite);
  const now = Date.now();
  const positions = bound ? [bound.position, ...legacy] : legacy;
  return intent === 'interrupt'
    ? Math.min(now, ...positions) - 1
    : Math.max(now, ...positions.map((position) => position + 1));
};
export const patchQueue = (
  context: CrewContext,
  id: string,
  patch: Partial<WorkQueue>,
  effect: (action: () => void) => void = (action) => action(),
): void => {
  const current = findEntity<WorkQueue>(context, 'work_queue', id);
  if (
    !current ||
    Object.entries(patch).every(([key, value]) => current[key as keyof WorkQueue] === value)
  )
    return;
  if (patch.paused) effect(() => context.queueChains.delete(id));
  context.board.record(
    'work_queue',
    { ...current, ...patch, updatedAt: new Date().toISOString() },
    'system',
    'Updated work queue',
  );
};
const requestOrder = (a: ChatRequest, b: ChatRequest) =>
  a.order - b.order || a.id.localeCompare(b.id);

interface QueueState {
  lanes: Map<string, ChatRequest[]>;
  waiting: Set<string>;
  profileEdits: { lane: string; request: Readonly<ChatRequest>; roleId: string; runId: string }[];
}
const queueStates = new WeakMap<Board, QueueState & { version: number; head: number }>();

const buildQueueState = (context: CrewContext): QueueState => {
  const lanes = new Map<string, ChatRequest[]>();
  for (const request of unsettledChatRequests(context).filter(requestPending)) {
    const id = laneId(context, request.threadId, request.rootRunId);
    const requests = lanes.get(id);
    if (requests) requests.push(request);
    else lanes.set(id, [request]);
  }
  for (const requests of lanes.values()) requests.sort(requestOrder);
  // An exact profile edit is a workspace decision even when asked from a job conversation.
  const questions = context.board.list<UserInputRequest>('user_input');
  const pending = questions.filter(
    (q) => q.status === 'pending' && !(q.cardId && q.profileEditConfirmation),
  );
  const runs = runHeaders(
    context.board,
    pending.map((q) => q.runId),
  );
  const waiting = new Set(
    pending.map((q) => {
      const run = runs.get(q.runId);
      return run ? runLane(context, run) : workQueueId(q.cardId, q.sourceThreadId);
    }),
  );
  // Only a queued head can claim priority. Reuse the same board snapshot as the lane holds.
  const edits = new Map(questions.filter(pendingProfileEdit).map((q) => [q.id, q]));
  const profileEdits: QueueState['profileEdits'] = [];
  for (const [lane, [head]] of lanes) {
    if (!head?.userInputId || waiting.has(lane)) continue;
    const question = edits.get(head.userInputId);
    if (
      question?.continuationRequestId === head.id &&
      head.deliveries.some((d) => d.roleId === question.roleId && d.status === 'queued')
    )
      profileEdits.push({
        lane,
        request: head,
        roleId: question.roleId,
        runId: question.runId,
      });
  }
  return { lanes, waiting, profileEdits };
};

/**
 * Lanes and pending-question holds, computed once per board change. `data_version` is read inside
 * the read transaction, so it names the snapshot the lanes come from and a commit by another
 * connection always rebuilds them. Uncommitted state inside an outer transaction is computed
 * directly and never cached.
 */
const queueState = (context: CrewContext): QueueState => {
  const { board } = context;
  if (board.db.inTransaction) return buildQueueState(context);
  return board.db.transaction(() => {
    const version = readDataVersion(board.db);
    const head = readEventHead(board.db);
    const cached = queueStates.get(board);
    if (cached?.version === version && cached.head === head) return cached;
    const state = { version, head, ...buildQueueState(context) };
    queueStates.set(board, state);
    return state;
  })();
};

// Callers edit deliveries and save them; a deep copy keeps a failed save out of the cache.
export const queueRequests = (context: CrewContext, id: string): ChatRequest[] =>
  structuredClone(queueState(context).lanes.get(id) ?? []);

/** The workspace projection needs every lane's pending requests in queue order. */
export const queueRequestsByLane = (context: CrewContext): Map<string, ChatRequest[]> =>
  new Map([...queueState(context).lanes].map(([id, requests]) => [id, structuredClone(requests)]));

export const queueWaiting = (context: CrewContext, id: string): boolean =>
  queueState(context).waiting.has(id);
export const queuedProfileEdits = (context: CrewContext): Readonly<QueueState['profileEdits']> =>
  queueState(context).profileEdits;
export const runLane = (
  context: CrewContext,
  run: Pick<Run, 'cardId' | 'threadId' | 'rootRunId' | 'id' | 'routineId'>,
): string => {
  if (run.cardId) return workQueueId(run.cardId, run.threadId ?? '');
  const root = findEntity<Run>(context, 'run', run.rootRunId);
  const request = findEntity<ChatRequest>(context, 'chat_request', run.rootRunId);
  const origin = root || run;
  if (origin.routineId) return `routine:${origin.routineId}`;
  return workQueueId(null, request ? request.threadId : (origin.threadId ?? origin.id));
};
export const taskLane = (context: CrewContext, task: AgentTask): string => {
  return runLane(context, { ...task, rootRunId: task.rootRunId });
};
/** Include launch reservations and runnable child chains so setup/cleanup cannot overbook. */
export const activeQueues = (context: CrewContext): Map<string, Set<string>> => {
  const active = new Map<string, Set<string>>();
  const add = (id: string, root: string) => {
    const roots = active.get(id) ?? new Set<string>();
    roots.add(root);
    active.set(id, roots);
  };
  for (const run of activeRuns(context)) add(runLane(context, run), run.rootRunId ?? run.id);
  for (const reservation of context.queueReservations.values())
    add(reservation.lane, reservation.root);
  const tasks = tasksWithStatus(context, ['queued']);
  for (const [id, root] of context.queueChains) {
    const queue = findEntity<WorkQueue>(context, 'work_queue', id);
    if (
      !queue?.paused &&
      (active.has(id) || active.size < concurrency(context)) &&
      !queueWaiting(context, id) &&
      tasks.some(
        (task) =>
          task.rootRunId === root && task.status === 'queued' && taskParentReady(context, task),
      )
    )
      add(id, root);
  }
  return active;
};

export const saveRequest = (context: CrewContext, request: ChatRequest, publish = true): void => {
  const queue = ensureQueue(context, request.threadId, request.rootRunId);
  if (
    !findEntity<ChatRequest>(context, 'chat_request', request.id) &&
    !queueRequests(context, queue.id).length &&
    !activeQueues(context).has(queue.id)
  )
    patchQueue(context, queue.id, { order: nextOrder(context) });
  context.board.record('chat_request', request, 'user', 'Updated queued message');
  if (publish) context.publishChat(true);
};
