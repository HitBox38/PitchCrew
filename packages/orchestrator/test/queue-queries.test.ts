import { afterEach, expect, it, vi } from 'vitest';
import { rewind } from './helpers/rewind.ts';
import { Board, findRunAdmission } from '@pitchcrew/board';
import type {
  AgentTask,
  ChatRequest,
  Conversation,
  DelegationRound,
  Role,
  Run,
  UserInputRequest,
  WorkQueue,
} from '@pitchcrew/core';
import type { CrewContext } from '../src/crew/types.ts';
import {
  activeRuns,
  cardBusyFor,
  findEntity,
  hasWorkflowSkipNotice,
  queuedChatRequests,
  unsettledChatRequests,
} from '../src/crew/queue/queries.ts';
import {
  activeQueues,
  nextRequestOrder,
  queueRequests,
  queueRequestsByLane,
  queueWaiting,
  taskLane,
} from '../src/crew/queue/state.ts';
import { updateQueue } from '../src/crew/queue/commands.ts';
import { stopConversationWork } from '../src/crew/queue/stop.ts';
import { cancelRun } from '../src/crew/workflow.ts';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workspaceQueue } from '../src/crew/queue/projection.ts';
import { launchProblem } from '../src/crew/queue/admission.ts';
import { queueMayStart } from '../src/crew/queue/dispatch.ts';
import { canReadConversation } from '../src/crew/conversations.ts';
import { waitingOnUser } from '../src/crew/user-input/lifecycle.ts';

const boards: Board[] = [];
const directories: string[] = [];
const time = '2026-11-07T00:00:00.000Z';
const fixture = (board = new Board(':memory:')) => {
  boards.push(board);
  const context = {
    board,
    controllers: new Map(),
    queueReservations: new Map(),
    queueChains: new Map(),
    configuring: new Set(),
    taskPermissionsAllow: () => true,
    runtimeMaintenance: { held: () => false },
    runtimes: [{ id: 'codex', available: true, version: 'fictional', detail: '' }],
  } as unknown as CrewContext;
  return context;
};
const save = (
  context: CrewContext,
  kind: Parameters<Board['record']>[0],
  value: Parameters<Board['record']>[1],
) => context.board.record(kind, value, 'user', 'Synthetic queue fixture');
const thread = (context: CrewContext, id: string, patch: Partial<Conversation> = {}) => {
  const value: Conversation = {
    id,
    title: id,
    kind: 'direct',
    participants: ['writer'],
    leadId: null,
    cardId: null,
    createdBy: 'user',
    createdAt: time,
    updatedAt: time,
    archived: false,
    pinned: false,
    configurations: {},
    ...patch,
  };
  save(context, 'conversation', value);
  return value;
};
const queue = (context: CrewContext, item: Conversation, patch: Partial<WorkQueue> = {}) => {
  const value: WorkQueue = {
    id: item.cardId ? `job:${item.cardId}` : `conversation:${item.id}`,
    cardId: item.cardId,
    threadId: item.id,
    order: 1,
    paused: false,
    reason: '',
    updatedAt: time,
    ...patch,
  };
  save(context, 'work_queue', value);
  return value;
};
const run = (context: CrewContext, id: string, patch: Partial<Run> = {}) => {
  const value: Run = {
    id,
    cardId: null,
    roleId: 'writer',
    runtime: 'codex',
    status: 'completed',
    message: 'Synthetic completed turn',
    startedAt: time,
    finishedAt: time,
    mode: 'chat',
    threadId: 'origin',
    ...patch,
  };
  save(context, 'run', value);
  return value;
};
const task = (context: CrewContext, id: string, patch: Partial<AgentTask> = {}) => {
  const value: AgentTask = {
    id,
    parentRunId: 'parent',
    rootRunId: 'parent',
    roleId: 'writer',
    cardId: null,
    mode: 'chat',
    trigger: 'message',
    threadId: 'origin',
    content: 'Synthetic follow-up',
    status: 'queued',
    runId: null,
    error: '',
    createdAt: time,
    ...patch,
  };
  save(context, 'task', value);
  return value;
};
const writer: Role = {
  id: 'writer',
  name: 'Writer',
  description: 'Synthetic queue role',
  runtime: 'codex',
  model: '',
  enabled: true,
  instructions: '',
};

afterEach(async () => {
  vi.restoreAllMocks();
  for (const board of boards.splice(0)) board.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
const fileFixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-queue-state-'));
  directories.push(directory);
  const path = join(directory, 'board.sqlite');
  return { context: fixture(new Board(path)), path };
};
const pendingRequest = (id: string, order: number, threadId = 'origin'): ChatRequest => ({
  id,
  threadId,
  messageId: `${id}-message`,
  content: 'Synthetic queued message',
  attachments: [],
  createdAt: time,
  order,
  deliveries: [{ roleId: 'writer', status: 'queued', runId: null, error: '' }],
});
const laneIds = (context: CrewContext, lane: string) =>
  queueRequests(context, lane).map((request) => request.id);

it('keeps workflow skip notices separate for each job in the initiating action', () => {
  const context = fixture();
  const parent = run(context, 'parent', { rootRunId: 'root' });
  const message = 'The queued draft was skipped because the job status is in review.';
  save(context, 'message', {
    id: 'skip-notice',
    threadId: 'shared',
    from: 'system',
    to: 'writer',
    cardId: 'first-job',
    runId: parent.id,
    content: message,
    createdAt: time,
  });
  const first = task(context, 'first', {
    threadId: 'shared',
    rootRunId: 'root',
    cardId: 'first-job',
    mode: 'workflow',
  });
  const second = { ...first, id: 'second', cardId: 'second-job' };
  expect(hasWorkflowSkipNotice(context, first, message)).toBe(true);
  expect(hasWorkflowSkipNotice(context, second, message)).toBe(false);
  expect(hasWorkflowSkipNotice(context, { ...first, rootRunId: 'new-root' }, message)).toBe(false);
});

it('scans requests once for eligible lanes and regroups their current deliveries on refresh', () => {
  const context = fixture();
  queue(context, thread(context, 'routine'), { id: 'routine:weekly' });
  queue(context, thread(context, 'orphan', { cardId: 'deleted-job' }));
  const prepared = vi.spyOn(context.board.db, 'prepare');
  const scans = () =>
    prepared.mock.calls.filter(([sql]) => sql.includes("json_each(e.json,'$.deliveries')")).length;
  expect(workspaceQueue(context).queues).toEqual([]);
  expect(scans()).toBe(0);

  const first = queue(context, thread(context, 'first'));
  const second = queue(context, thread(context, 'second'), { order: 2 });
  const request = (
    id: string,
    threadId: string,
    order: number,
    rootRunId?: string,
  ): ChatRequest => ({
    id,
    threadId,
    order,
    rootRunId,
    messageId: id,
    content: 'Fictional request',
    attachments: [],
    createdAt: time,
    deliveries: [{ roleId: 'writer', status: 'queued', runId: null, error: '' }],
  });
  const root = request('z', first.threadId, 2);
  const child = request('a', second.threadId, 2, root.id);
  for (const entry of [
    root,
    child,
    request('b', first.threadId, 1),
    request('c', second.threadId, 1),
  ])
    save(context, 'chat_request', entry);

  const projected = () =>
    workspaceQueue(context).queues.map((lane) => ({
      id: lane.id,
      requests: lane.requests.map((entry) => entry.id),
    }));
  expect(projected()).toEqual([
    { id: first.id, requests: ['b', 'a', 'z'] },
    { id: second.id, requests: ['c'] },
  ]);
  expect(scans()).toBe(1);
  save(context, 'chat_request', {
    ...child,
    deliveries: [{ ...child.deliveries[0], status: 'cancelled' }],
  });
  expect(projected()).toEqual([
    { id: first.id, requests: ['b', 'z'] },
    { id: second.id, requests: ['c'] },
  ]);
  expect(scans()).toBe(2);
});

it('blocks only on active work for this card and admits only sibling delegates', () => {
  const context = fixture();
  const cardId = 'job';
  const ordinary = task(context, 'ordinary', { cardId });
  const delegate = task(context, 'delegate', { cardId, roundPart: 'delegate', roundId: 'round' });
  const sibling = task(context, 'sibling', { cardId, roundPart: 'delegate', roundId: 'round' });
  run(context, 'other-card', { cardId: 'elsewhere', status: 'running' });
  run(context, 'waiting', { cardId, status: 'waiting' });
  const cleanup = run(context, 'cleanup', { cardId });
  expect(cardBusyFor(context, ordinary)).toBe(false);
  const active = run(context, 'active', { cardId, status: 'running', taskId: sibling.id });
  expect(cardBusyFor(context, ordinary)).toBe(true);
  expect(cardBusyFor(context, delegate)).toBe(false);
  expect(cardBusyFor(context, { ...delegate, roundPart: 'collection' })).toBe(true);
  expect(cardBusyFor(context, { ...delegate, roundId: 'elsewhere' })).toBe(true);
  context.controllers.set(cleanup.id, new AbortController());
  expect(cardBusyFor(context, delegate)).toBe(true);
  context.controllers.delete(cleanup.id);
  context.controllers.set(active.id, new AbortController());
  save(context, 'run', { ...active, status: 'completed' });
  expect(cardBusyFor(context, ordinary)).toBe(true);
  expect(cardBusyFor(context, delegate)).toBe(false);
  context.controllers.delete(active.id);
  expect(cardBusyFor(context, ordinary)).toBe(false);
});

it('checks the current participant list, tombstones and missing legacy chats by ID', () => {
  const context = fixture();
  expect(canReadConversation(context, 'writer', 'writer')).toBe(true);
  expect(canReadConversation(context, 'writer', 'crew')).toBe(true);
  expect(canReadConversation(context, 'writer', 'missing')).toBe(false);
  for (const id of ['writer', 'crew']) {
    const item = thread(context, id, { archived: true });
    expect(canReadConversation(context, 'writer', id)).toBe(true);
    save(context, 'conversation', { ...item, participants: ['scout'] });
    expect(canReadConversation(context, 'writer', id)).toBe(false);
    save(context, 'conversation', { ...item, deletedAt: time });
    expect(canReadConversation(context, 'writer', id)).toBe(false);
  }
});

it('uses the active run set, primary keys and pending participant index for admission', () => {
  const context = fixture();
  const item = task(context, 'task', { cardId: 'job' });
  const planFor = (select: () => unknown, ...params: string[]) => {
    const prepare = vi.spyOn(context.board.db, 'prepare');
    select();
    const [sql] = prepare.mock.calls[0];
    prepare.mockRestore();
    return (
      context.board.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]
    )
      .map((row) => row.detail)
      .join('\n');
  };
  const cardPlan = planFor(() => cardBusyFor(context, item), '[]', 'job');
  expect(cardPlan).toContain('entities_queue_status');
  expect(cardPlan).toContain('sqlite_autoindex_entities_1');
  expect(cardPlan).toContain('INTEGER PRIMARY KEY (rowid=?)');
  expect(cardPlan).not.toMatch(/entities_run_card|SCAN entities/);
  expect(
    planFor(() => canReadConversation(context, 'writer', 'dm'), 'conversation', 'dm'),
  ).toContain('sqlite_autoindex_entities_1');
  expect(planFor(() => waitingOnUser(context, 'dm', 'writer'), 'dm', 'writer')).toContain(
    'entities_pending_participant',
  );
});

it('retains terminal controller-owned cleanup, launch reservations and insertion order', () => {
  const context = fixture();
  const origin = thread(context, 'origin');
  queue(context, origin);
  const cleanup = run(context, 'cleanup', { rootRunId: 'parent' });
  const parent = run(context, 'parent', { roleId: 'scout', status: 'running', finishedAt: null });
  context.controllers.set(cleanup.id, new AbortController());
  context.controllers.set('no-longer-stored', new AbortController());
  context.queueReservations.set('reservation', {
    lane: 'conversation:reserved',
    root: 'reservation-root',
    thread: 'reserved',
    role: 'writer',
  });
  expect(activeRuns(context).map((entry) => entry.id)).toEqual([cleanup.id, parent.id]);
  expect([...activeQueues(context)]).toEqual([
    ['conversation:origin', new Set(['parent'])],
    ['conversation:reserved', new Set(['reservation-root'])],
  ]);
  expect(
    launchProblem(context, {
      cardId: null,
      threadId: origin.id,
      roleId: 'writer',
      rootRunId: parent.id,
    }),
  ).toBe('This conversation participant already has an active turn.');
  const projection = workspaceQueue(context);
  expect(projection.active).toBe(2);
  expect(projection.queues[0].runs.map((entry) => entry.id)).toEqual([cleanup.id, parent.id]);
  context.controllers.delete(cleanup.id);
  expect(activeRuns(context).map((entry) => entry.id)).toEqual([parent.id]);
});

it('looks up completed parents for admitted chains and oldest ready follow-ups in a DM', async () => {
  const context = fixture();
  save(context, 'role', writer);
  const origin = thread(context, 'origin');
  const dm = thread(context, 'dm', { kind: 'agent_dm', participants: ['scout', 'writer'] });
  const first = queue(context, origin);
  const later = queue(context, thread(context, 'later'), { order: 2 });
  const parent = run(context, 'parent', { roleId: 'scout' });
  const followup = task(context, 'follow-up', { threadId: dm.id });
  expect(taskLane(context, followup)).toBe(first.id);
  context.queueChains.set(first.id, parent.id);
  expect(activeQueues(context).get(first.id)).toEqual(new Set([parent.id]));
  expect(await queueMayStart(context, first.id, parent.id)).toBe(true);
  context.queueChains.clear();
  expect(await queueMayStart(context, later.id, 'later-root')).toBe(false);
  expect(await queueMayStart(context, first.id, parent.id)).toBe(true);
  expect(workspaceQueue(context).queues[0].tasks.map((entry) => entry.id)).toEqual([followup.id]);
});

it('keeps failed tasks visible only in their paused lane and preserves routine and round roots', () => {
  const context = fixture();
  const origin = thread(context, 'origin');
  const paused = queue(context, origin, {
    paused: true,
    pauseKind: 'failed',
    reason: 'Synthetic failure',
  });
  const other = thread(context, 'other');
  queue(context, other, { order: 2 });
  run(context, 'parent');
  run(context, 'other-parent', { threadId: other.id });
  const failed = task(context, 'failed', { status: 'failed', error: 'Synthetic failure' });
  task(context, 'hidden-failure', {
    rootRunId: 'other-parent',
    parentRunId: 'other-parent',
    threadId: other.id,
    status: 'failed',
  });
  run(context, 'routine-parent', { threadId: other.id, routineId: 'routine' });
  const routine = task(context, 'routine-followup', {
    rootRunId: 'routine-parent',
    parentRunId: 'routine-parent',
    threadId: other.id,
  });
  context.queueChains.set('routine:routine', 'routine-parent');
  expect(taskLane(context, routine)).toBe('routine:routine');
  expect(workspaceQueue(context)).toMatchObject({
    active: 1,
    background: 1,
    queues: [{ id: paused.id, state: 'paused', tasks: [{ id: failed.id }] }],
  });
  const round: DelegationRound = {
    id: 'round',
    threadId: other.id,
    cardId: null,
    leadId: 'scout',
    initiator: 'user',
    rootRunId: 'round-request',
    parentRunId: null,
    requestId: 'round-request',
    delegates: [{ roleId: 'writer', taskId: 'round-delegate', threadId: 'dm' }],
    collectionTaskId: 'round-collection',
    status: 'queued',
    createdAt: time,
    settledAt: null,
  };
  save(context, 'delegation_round', round);
  save(context, 'chat_request', {
    id: 'round-request',
    threadId: other.id,
    messageId: 'round-message',
    content: 'Synthetic round',
    attachments: [],
    createdAt: time,
    order: 1,
    deliveries: [],
  });
  task(context, 'round-delegate', {
    rootRunId: round.rootRunId,
    parentRunId: round.rootRunId,
    roundId: round.id,
    roundPart: 'delegate',
    threadId: 'dm',
    status: 'completed',
  });
  const collection = task(context, 'round-collection', {
    rootRunId: round.rootRunId,
    parentRunId: round.rootRunId,
    roundId: round.id,
    roundPart: 'collection',
    threadId: other.id,
  });
  context.queueChains.set(`conversation:${other.id}`, round.rootRunId);
  expect(taskLane(context, collection)).toBe(`conversation:${other.id}`);
  expect(activeQueues(context).get(`conversation:${other.id}`)).toEqual(new Set([round.rootRunId]));
  const delegate = context.board.get<AgentTask>('task', 'round-delegate');
  rewind(context.board, 'task', { ...delegate, status: 'waiting' }, 'user', 'Synthetic question');
  expect(activeQueues(context).has(`conversation:${other.id}`)).toBe(false);
  save(context, 'task', delegate);
  save(context, 'delegation_round', { ...round, status: 'cancelled' });
  expect(activeQueues(context).has(`conversation:${other.id}`)).toBe(false);
});

it('preserves job-wide pending-question holds across attached conversations', async () => {
  const context = fixture();
  save(context, 'role', writer);
  const first = thread(context, 'job-first', { cardId: 'job' });
  const second = thread(context, 'job-second', { cardId: 'job' });
  const jobQueue = queue(context, first);
  run(context, 'parent', { cardId: 'job', threadId: first.id });
  const followup = task(context, 'job-followup', { cardId: 'job', threadId: second.id });
  context.queueChains.set(jobQueue.id, 'parent');
  const question: UserInputRequest = {
    id: 'question',
    threadId: first.id,
    sourceThreadId: first.id,
    roleId: 'writer',
    runId: 'parent',
    messageId: 'question-message',
    cardId: 'job',
    question: 'Synthetic question',
    reason: '',
    continuationNotes: '',
    options: [],
    multiSelect: false,
    createdAt: time,
    status: 'pending',
  };
  save(context, 'user_input', question);
  expect(waitingOnUser(context, first.id, 'writer')).toBe(true);
  expect(waitingOnUser(context, first.id, 'scout')).toBe(false);
  expect(waitingOnUser(context, second.id, 'writer')).toBe(false);
  expect(taskLane(context, followup)).toBe(jobQueue.id);
  expect(queueWaiting(context, jobQueue.id)).toBe(true);
  expect(activeQueues(context).has(jobQueue.id)).toBe(false);
  expect(
    launchProblem(context, {
      cardId: 'job',
      threadId: second.id,
      roleId: 'writer',
      rootRunId: 'parent',
    }),
  ).toBe('Waiting for your answer.');
  expect(await queueMayStart(context, 'conversation:unrelated', 'unrelated')).toBe(true);
  save(context, 'user_input', { ...question, status: 'answered' });
  expect(waitingOnUser(context, first.id, 'writer')).toBe(false);
});

it('uses the status index and never parses unrelated settled run/task payloads in normal queue paths', async () => {
  const context = fixture();
  save(context, 'role', writer);
  const origin = thread(context, 'origin');
  const activeQueue = queue(context, origin);
  const parent = run(context, 'parent');
  const followup = task(context, 'follow-up');
  context.queueChains.set(activeQueue.id, parent.id);
  const insert = context.board.db.prepare('INSERT INTO entities(kind,id,json) VALUES (?,?,?)');
  const sentinel = 'UNRELATED_SETTLED_HISTORY_MUST_NOT_BE_PARSED';
  context.board.db.transaction(() => {
    for (let index = 0; index < 10_000; index++) {
      const root = `old-root-${Math.floor(index / 5)}`;
      if (index % 5 === 0)
        insert.run('run', root, JSON.stringify({ ...parent, id: root, message: sentinel }));
      insert.run(
        'run',
        `old-run-${index}`,
        JSON.stringify({
          ...parent,
          id: `old-run-${index}`,
          rootRunId: root,
          taskId: `old-task-${index}`,
          message: sentinel,
        }),
      );
      insert.run(
        'task',
        `old-task-${index}`,
        JSON.stringify({
          ...followup,
          id: `old-task-${index}`,
          rootRunId: root,
          parentRunId: root,
          status: 'completed',
          runId: `old-run-${index}`,
          content: sentinel,
        }),
      );
    }
  })();
  const original = JSON.parse;
  vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text.includes(sentinel)) throw new Error('Unrelated settled history was deserialized.');
    return original(text, reviver);
  });
  const list = vi.spyOn(context.board, 'list');
  expect(activeQueues(context).get(activeQueue.id)).toEqual(new Set([parent.id]));
  expect(workspaceQueue(context).queues[0].tasks).toHaveLength(1);
  expect(
    launchProblem(context, {
      cardId: null,
      threadId: origin.id,
      roleId: 'writer',
      rootRunId: parent.id,
    }),
  ).toBe('');
  context.queueChains.clear();
  expect(await queueMayStart(context, activeQueue.id, parent.id)).toBe(true);
  expect(list.mock.calls.every(([kind]) => kind !== 'run' && kind !== 'task')).toBe(true);
  const plan = context.board.db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT rowid AS position,json FROM entities WHERE kind='task' AND json_extract(json,'$.status') IN (SELECT value FROM json_each(?))",
    )
    .all('["queued"]') as { detail: string }[];
  expect(plan.some((entry) => entry.detail.includes('entities_queue_status'))).toBe(true);
});

it('recomputes lanes and question holds after own, rolled-back and other-connection writes', async () => {
  const { context, path } = await fileFixture();
  const origin = thread(context, 'origin');
  const lane = queue(context, origin).id;
  save(context, 'chat_request', pendingRequest('first', 2));
  expect(laneIds(context, lane)).toEqual(['first']);
  save(context, 'chat_request', pendingRequest('second', 1));
  expect(laneIds(context, lane)).toEqual(['second', 'first']);
  // An outer transaction reads its own uncommitted rows, which must never outlive a rollback.
  expect(() =>
    context.board.db.transaction(() => {
      save(context, 'chat_request', pendingRequest('rolled-back', 0));
      expect(laneIds(context, lane)).toEqual(['rolled-back', 'second', 'first']);
      throw new Error('Synthetic rollback');
    })(),
  ).toThrow('Synthetic rollback');
  // The next commit reuses the rolled-back event ID, so nothing may have cached that state.
  save(context, 'chat_request', pendingRequest('committed', 0));
  expect(laneIds(context, lane)).toEqual(['committed', 'second', 'first']);
  const other = new Database(path);
  other
    .prepare("UPDATE entities SET json = ? WHERE kind = 'chat_request' AND id = 'first'")
    .run(JSON.stringify(pendingRequest('first', -1)));
  other.close();
  expect(laneIds(context, lane)).toEqual(['first', 'committed', 'second']);
  expect(queueWaiting(context, lane)).toBe(false);
  const otherBoard = new Board(path);
  otherBoard.record(
    'user_input',
    {
      id: 'question',
      threadId: 'origin',
      sourceThreadId: 'origin',
      roleId: 'writer',
      runId: 'missing-run',
      messageId: 'question-message',
      cardId: null,
      question: 'Synthetic question',
      reason: '',
      continuationNotes: '',
      options: [],
      multiSelect: false,
      createdAt: time,
      status: 'pending',
    } satisfies UserInputRequest,
    'writer',
    'Synthetic question',
  );
  otherBoard.close();
  expect(queueWaiting(context, lane)).toBe(true);
});

it('returns copies, so an edit whose save fails never reaches later reads', () => {
  const context = fixture();
  const origin = thread(context, 'origin');
  const lane = queue(context, origin).id;
  save(context, 'chat_request', pendingRequest('first', 1));
  const [request] = queueRequests(context, lane);
  request.deliveries[0].status = 'paused';
  queueRequestsByLane(context).get(lane)![0].deliveries[0].status = 'cancelled';
  vi.spyOn(context.board, 'record').mockImplementationOnce(() => {
    throw new Error('Synthetic save failure');
  });
  expect(() => save(context, 'chat_request', request)).toThrow('Synthetic save failure');
  expect(queueRequests(context, lane)[0].deliveries[0].status).toBe('queued');
  expect(queueRequestsByLane(context).get(lane)![0]).toEqual(
    findEntity<ChatRequest>(context, 'chat_request', 'first'),
  );
});

it('reads only running, owned or controller-held runs for Stop, Move and run cancel', () => {
  const context = fixture();
  Object.assign(context, {
    streamingMessages: new Map(),
    deepReviewExecutions: new Map(),
    publishChat: () => {},
    drainTasks: async () => {},
    drainConversationQueue: async () => {},
    cancelRun: (id: string) => cancelRun(context, id),
  });
  save(context, 'role', writer);
  const origin = thread(context, 'origin');
  const activeLane = queue(context, origin).id;
  const idle = thread(context, 'idle');
  const idleLane = queue(context, idle, { order: 2 }).id;
  run(context, 'live', { status: 'running', threadId: 'origin', finishedAt: null });
  const insert = context.board.db.prepare('INSERT INTO entities(kind,id,json) VALUES (?,?,?)');
  const sentinel = 'UNRELATED_SETTLED_HISTORY_MUST_NOT_BE_PARSED';
  context.board.db.transaction(() => {
    for (let index = 0; index < 2_000; index++) {
      const value = { id: `old-${index}`, threadId: 'elsewhere', cardId: null, message: sentinel };
      insert.run('run', value.id, JSON.stringify({ ...value, status: 'completed' }));
      insert.run('task', value.id, JSON.stringify({ ...value, status: 'completed' }));
    }
  })();
  const original = JSON.parse;
  vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text.includes(sentinel)) throw new Error('Unrelated settled history was deserialized.');
    return original(text, reviver);
  });
  const list = vi.spyOn(context.board, 'list');
  const statements: string[] = [];
  const prepare = context.board.db.prepare.bind(context.board.db);
  vi.spyOn(context.board.db, 'prepare').mockImplementation((sql: string) => {
    statements.push(sql);
    return prepare(sql);
  });
  const controller = new AbortController();
  context.controllers.set('live', controller);
  updateQueue(context, idleLane, { action: 'move', beforeId: activeLane });
  expect(() => updateQueue(context, activeLane, { action: 'move', beforeId: null })).toThrow(
    'Running queues cannot be reordered.',
  );
  updateQueue(context, activeLane, { action: 'stop' });
  expect(controller.signal.aborted).toBe(true);
  stopConversationWork(context, 'origin');
  stopConversationWork(context, 'idle');
  expect(list.mock.calls.every(([kind]) => kind !== 'run' && kind !== 'task')).toBe(true);
  const runScans = statements.filter((sql) => /kind\s*=\s*'run'/.test(sql));
  expect(runScans.length).toBeGreaterThan(0);
  for (const sql of runScans)
    expect(sql).toMatch(/\$\.status|\bid\s*(=|IN)|\$\.cardId|\$\.threadId/);
});

it('matches a cancelled run chain to its questions without parsing other runs in full', () => {
  const context = fixture();
  Object.assign(context, {
    streamingMessages: new Map(),
    deepReviewExecutions: new Map(),
    publishChat: () => {},
    drainTasks: async () => {},
    drainConversationQueue: async () => {},
  });
  save(context, 'role', writer);
  const origin = thread(context, 'origin');
  queue(context, origin);
  run(context, 'live', { status: 'running', finishedAt: null });
  const sentinel = 'OTHER_RUN_CONFIGURATION_MUST_NOT_BE_PARSED';
  const question = (id: string, runId: string, status: UserInputRequest['status']) =>
    save(context, 'user_input', {
      id,
      threadId: origin.id,
      sourceThreadId: origin.id,
      roleId: 'writer',
      runId,
      messageId: `${id}-message`,
      cardId: null,
      question: 'Synthetic question',
      reason: '',
      continuationNotes: '',
      options: [],
      multiSelect: false,
      createdAt: time,
      status,
    } satisfies UserInputRequest);
  // Every saved question is matched against the chain; its run's configuration is never needed.
  for (let index = 0; index < 50; index++) {
    const configuration = { revision: sentinel } as unknown as Run['configuration'];
    run(context, `old-${index}`, { configuration });
    question(`old-question-${index}`, `old-${index}`, 'answered');
  }
  question('live-question', 'live', 'pending');
  const original = JSON.parse;
  vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text.includes(sentinel)) throw new Error('Another run was parsed in full.');
    return original(text, reviver);
  });
  const controller = new AbortController();
  context.controllers.set('live', controller);
  cancelRun(context, 'live');
  expect(controller.signal.aborted).toBe(true);
  const status = (id: string) => context.board.get<UserInputRequest>('user_input', id).status;
  expect(status('live-question')).toBe('cancelled');
  expect(status('old-question-0')).toBe('answered');
});

it('reuses fixed scheduler reads on one connection while rebinding every lookup', () => {
  const context = fixture();
  const followup = task(context, 'followup', { cardId: 'job' });
  const parent = run(context, 'parent', { cardId: 'job' });
  const check = () => {
    expect(context.board.get<Run>('run', parent.id).status).toBe('completed');
    expect(findEntity(context, 'run', 'absent')).toBeUndefined();
    expect(findRunAdmission(context.board, parent.id)?.roleId).toBe(parent.roleId);
    expect(waitingOnUser(context, 'thread', parent.roleId)).toBe(false);
    return cardBusyFor(context, followup);
  };
  expect(check()).toBe(false);
  const prepare = vi.spyOn(context.board.db, 'prepare');
  context.controllers.set(parent.id, new AbortController());
  expect(check()).toBe(true);
  context.controllers.delete(parent.id);
  expect(check()).toBe(false);
  expect(prepare).not.toHaveBeenCalled();
  prepare.mockRestore();
  const other = fixture();
  expect(findRunAdmission(other.board, parent.id)).toBeUndefined();
  expect(findEntity(other, 'run', parent.id)).toBeUndefined();
});

it('looks up one entity and selects chat requests by delivery status without parsing settled ones', () => {
  const context = fixture();
  task(context, 'queued-task');
  const request = (id: string, status: ChatRequest['deliveries'][number]['status']) =>
    ({
      id,
      threadId: 'origin',
      order: 1,
      deliveries: [{ roleId: 'writer', status, runId: null, error: '' }],
    }) as unknown as ChatRequest;
  save(context, 'chat_request', request('queued-request', 'queued'));
  save(context, 'chat_request', request('paused-request', 'paused'));
  const insert = context.board.db.prepare('INSERT INTO entities(kind,id,json) VALUES (?,?,?)');
  const sentinel = 'UNRELATED_SETTLED_HISTORY_MUST_NOT_BE_PARSED';
  context.board.db.transaction(() => {
    for (let index = 0; index < 2_000; index++) {
      const id = `old-request-${index}`;
      const status = index % 2 ? 'completed' : 'cancelled';
      insert.run('task', `old-task-${index}`, JSON.stringify({ id, status, content: sentinel }));
      insert.run('chat_request', id, JSON.stringify({ ...request(id, status), message: sentinel }));
    }
  })();
  const original = JSON.parse;
  vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text.includes(sentinel)) throw new Error('Unrelated settled history was deserialized.');
    return original(text, reviver);
  });
  const list = vi.spyOn(context.board, 'list');
  expect(findEntity<AgentTask>(context, 'task', 'queued-task')?.id).toBe('queued-task');
  expect(findEntity(context, 'task', 'missing')).toBeUndefined();
  expect(findEntity(context, 'task', undefined)).toBeUndefined();
  expect(queuedChatRequests(context).map((item) => item.id)).toEqual(['queued-request']);
  expect(unsettledChatRequests(context).map((item) => item.id)).toEqual([
    'queued-request',
    'paused-request',
  ]);
  expect(list.mock.calls.some(([kind]) => kind === 'task' || kind === 'chat_request')).toBe(false);
});

it('reads a new request order through the order index, never before now on an empty board', () => {
  const context = fixture();
  const prepare = vi.spyOn(context.board.db, 'prepare');
  const before = Date.now();
  expect(nextRequestOrder(context, 'queue')).toBeGreaterThanOrEqual(before);
  expect(nextRequestOrder(context, 'interrupt')).toBeLessThan(Date.now());
  const queries = prepare.mock.calls.map(([sql]) => sql).filter((sql) => sql.includes('$.order'));
  // Each allocation reads the numeric bound and the (normally empty) legacy text orders.
  expect(queries).toHaveLength(4);
  const plans = queries.map((sql) =>
    (context.board.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[])
      .map((row) => row.detail)
      .join(' '),
  );
  for (const plan of plans) {
    expect(plan).toMatch(/entities_chat_request_(text_)?order/);
    expect(plan).not.toContain('TEMP B-TREE');
  }
  expect(plans.filter((plan) => plan.includes('entities_chat_request_text_order'))).toHaveLength(2);
});
