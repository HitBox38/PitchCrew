import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Board, jobSourceRevision, saveApplicationContext } from '@pitchcrew/board';
import { readProfile } from '@pitchcrew/packet';
import {
  workflowSeat,
  type AgentTask,
  type Card,
  type ChatRequest,
  type Conversation,
  type Role,
  type Run,
  type UserInputRequest,
  type WorkQueue,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import type { CrewContext } from '../src/crew/types.ts';
import { createConversation, migrateConversations } from '../src/crew/conversations.ts';
import {
  drainConversationQueue,
  sendConversation,
  updateRequest,
} from '../src/crew/conversation-queue.ts';
import { drainTasks } from '../src/crew/tasks.ts';
import { startTaskRun } from '../src/crew/task-start.ts';
import { addMessage } from '../src/crew/chat.ts';
import { queueMayStart } from '../src/crew/queue/dispatch.ts';
import * as queueState from '../src/crew/queue/state.ts';
import { enqueueBoardAction, requestProblem } from '../src/crew/queue/requests.ts';
import { tasksWithStatus } from '../src/crew/queue/queries.ts';
import { taskParentReady } from '../src/crew/delegation-rounds.ts';
import {
  needsFirstDraftBrief,
  workflowContextProblem,
} from '../src/crew/queue/workflow-context.ts';
import { cleanup, setup } from './helpers/daemon.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';

vi.mock('../src/crew/queue/dispatch.ts', async (original) => {
  const actual = await original<typeof import('../src/crew/queue/dispatch.ts')>();
  return { ...actual, queueMayStart: vi.fn(actual.queueMayStart) };
});
vi.mock('@pitchcrew/packet', async (original) => {
  const actual = await original<typeof import('@pitchcrew/packet')>();
  return { ...actual, readProfile: vi.fn(actual.readProfile) };
});
vi.mock('../src/crew/queue/requests.ts', async (original) => {
  const actual = await original<typeof import('../src/crew/queue/requests.ts')>();
  return { ...actual, requestProblem: vi.fn(actual.requestProblem) };
});

const resources: { directory: string; board: Board; context: CrewContext }[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const item of resources.splice(0)) {
    item.context.closing = true;
    item.board.close();
    await rm(item.directory, { recursive: true, force: true });
  }
});
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-drain-races-'));
  const board = new Board(join(directory, 'board.sqlite'));
  const context = {
    directory,
    board,
    closing: true,
    initializing: false,
    profileWriting: false,
    draining: false,
    drainAgain: false,
    configuring: new Set(),
    taskPermissionsAllow: () => true,
    runtimes: [{ id: 'codex', available: true }],
    runtimeMaintenance: { refreshOnRetry: vi.fn(async () => {}), held: () => false },
    skills: () => [],
    publishChat: () => {},
    queueReservations: new Map(),
    queueChains: new Map(),
    controllers: new Map(),
    streamingMessages: new Map(),
    startChatRun: vi.fn(),
    startRun: vi.fn(),
  } as unknown as CrewContext;
  resources.push({ directory, board, context });
  context.addMessage = (...args) => addMessage(context, ...args);
  context.drainTasks = () => drainTasks(context);
  context.board.seedRoles('codex', true);
  migrateConversations(context);
  return context;
};
const gateOf = () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
};
const time = '2026-11-11T00:00:00.000Z';
const seedFollowUp = (context: CrewContext, cardId: string | null = null) => {
  createConversation(context, { title: 'Origin', participants: ['scout'] });
  const parent: Run = {
    id: 'parent',
    cardId,
    roleId: 'scout',
    runtime: 'codex',
    status: 'completed',
    message: 'Synthetic completed turn',
    startedAt: time,
    finishedAt: time,
    mode: 'chat',
    threadId: 'scout',
  };
  context.board.record('run', parent, 'user', 'Synthetic parent run');
  const task: AgentTask = {
    id: 'follow-up',
    parentRunId: 'parent',
    rootRunId: 'parent',
    roleId: 'writer',
    cardId,
    mode: 'chat',
    trigger: 'message',
    threadId: 'writer',
    content: 'Synthetic follow-up',
    status: 'queued',
    runId: null,
    error: '',
    createdAt: time,
  };
  context.board.record('task', task, 'scout', 'Synthetic queued follow-up');
  return task;
};
const storedTask = (context: CrewContext) => context.board.get<AgentTask>('task', 'follow-up');
const cancelTask = (context: CrewContext) =>
  context.board.record(
    'task',
    { ...storedTask(context), status: 'cancelled', error: 'Stopped by the user.' },
    'user',
    'Synthetic Stop',
  );

it('skips a queued delivery whose recipient an edit removed while an earlier request was starting', async () => {
  const context = await fixture();
  const group = createConversation(context, { title: 'Pair', participants: ['scout', 'writer'] });
  await sendConversation(context, group.id, { content: '@scout First' });
  const second = await sendConversation(context, group.id, { content: '@writer Second' });
  const { gate, release } = gateOf();
  vi.mocked(context.startChatRun).mockImplementationOnce(async () => {
    await gate;
    return { id: 'run-first' } as Run;
  });
  context.closing = false;
  const drain = drainConversationQueue(context);
  await vi.waitFor(() => expect(context.startChatRun).toHaveBeenCalledTimes(1));
  updateRequest(context, second.id, { action: 'edit', content: '@scout Second' });
  release();
  await expect(drain).resolves.toBeUndefined();
  context.closing = true;
  expect(context.board.get<ChatRequest>('chat_request', second.id).deliveries).toEqual([
    { roleId: 'scout', status: 'queued', runId: null, error: '' },
  ]);
});

it('does not launch a chat request removed while admission was awaited', async () => {
  const context = await fixture();
  const request = await sendConversation(context, 'scout', { content: 'Do the thing' });
  const { gate, release } = gateOf();
  vi.mocked(queueMayStart).mockImplementationOnce(async () => {
    await gate;
    return true;
  });
  context.closing = false;
  const drain = drainConversationQueue(context);
  await vi.waitFor(() => expect(queueMayStart).toHaveBeenCalled());
  updateRequest(context, request.id, { action: 'remove' });
  release();
  await drain;
  context.closing = true;
  expect(context.startChatRun).not.toHaveBeenCalled();
  expect(context.board.get<ChatRequest>('chat_request', request.id).deliveries[0]?.status).toBe(
    'cancelled',
  );
});

it('cancels removed participants on a paused lane without reading its head', async () => {
  const context = await fixture();
  const group = createConversation(context, { title: 'Pair', participants: ['scout', 'writer'] });
  const saved = await sendConversation(context, group.id, { content: '@scout Wait here.' });
  const revoked = await sendConversation(context, group.id, { content: '@writer Wait here.' });
  queueState.patchQueue(context, queueState.laneId(context, group.id), { paused: true });
  context.board.record('conversation', { ...group, participants: ['scout'] }, 'user', 'Left');
  const heads = vi.spyOn(queueState, 'queueRequests');
  const list = vi.spyOn(context.board, 'list');
  context.closing = false;
  await drainConversationQueue(context);
  context.closing = true;
  expect(heads).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalledWith('conversation');
  expect(context.board.get<ChatRequest>('chat_request', saved.id).deliveries[0]?.status).toBe(
    'queued',
  );
  expect(context.board.get<ChatRequest>('chat_request', revoked.id).deliveries[0]?.status).toBe(
    'cancelled',
  );
  expect(context.startChatRun).not.toHaveBeenCalled();
});

it('rechecks a conversation tombstone after queue admission', async () => {
  const context = await fixture();
  const group = createConversation(context, { title: 'Will close', participants: ['scout'] });
  await sendConversation(context, group.id, { content: 'Wait here.' });
  const entered = gateOf();
  const admission = gateOf();
  vi.mocked(queueMayStart).mockImplementationOnce(async () => {
    entered.release();
    await admission.gate;
    return true;
  });
  context.closing = false;
  const drain = drainConversationQueue(context);
  await entered.gate;
  context.board.record('conversation', { ...group, deletedAt: time }, 'user', 'Deleted');
  admission.release();
  await drain;
  context.closing = true;
  expect(context.startChatRun).not.toHaveBeenCalled();
});

it('leaves a crew follow-up cancelled when Stop lands while admission is awaited', async () => {
  const context = await fixture();
  seedFollowUp(context);
  const { gate, release } = gateOf();
  vi.mocked(queueMayStart).mockImplementationOnce(async () => {
    await gate;
    return true;
  });
  context.closing = false;
  const drain = drainTasks(context);
  await vi.waitFor(() => expect(queueMayStart).toHaveBeenCalled());
  cancelTask(context);
  release();
  await drain;
  context.closing = true;
  expect(context.startChatRun).not.toHaveBeenCalled();
  expect(storedTask(context).status).toBe('cancelled');
});

it('rechecks card ownership acquired while queue admission was awaited', async () => {
  const context = await fixture();
  const task = seedFollowUp(context, 'job');
  const entered = gateOf();
  const admission = gateOf();
  vi.mocked(queueMayStart).mockImplementationOnce(async () => {
    entered.release();
    await admission.gate;
    return true;
  });
  context.closing = false;
  const drain = drainTasks(context);
  await entered.gate;
  // Cleanup still owns the completed parent; no database write announces this change.
  context.controllers.set(task.parentRunId, new AbortController());
  admission.release();
  await drain;
  context.closing = true;
  expect(context.startChatRun).not.toHaveBeenCalled();
  expect(storedTask(context).status).toBe('queued');
});

it('ends a run that started for a crew follow-up cancelled during launch', async () => {
  const context = await fixture();
  seedFollowUp(context);
  const { gate, release } = gateOf();
  const controller = new AbortController();
  vi.mocked(context.startChatRun).mockImplementationOnce(async () => {
    await gate;
    // Mirror the real launch: the run is saved with its task and the task is marked running only
    // if it is still queued, so a follow-up cancelled during the await stays cancelled.
    const saved: Run = {
      id: 'run-follow-up',
      cardId: null,
      roleId: 'writer',
      runtime: 'codex',
      status: 'running',
      message: 'Synthetic follow-up run',
      startedAt: time,
      finishedAt: null,
      mode: 'chat',
      threadId: 'writer',
      taskId: 'follow-up',
    };
    context.board.record('run', saved, 'orchestrator', 'Synthetic follow-up run');
    startTaskRun(context, saved);
    context.controllers.set('run-follow-up', controller);
    return saved;
  });
  context.closing = false;
  const drain = drainTasks(context);
  await vi.waitFor(() => expect(context.startChatRun).toHaveBeenCalledTimes(1));
  cancelTask(context);
  release();
  await drain;
  context.closing = true;
  expect(storedTask(context).status).toBe('cancelled');
  expect(controller.signal.aborted).toBe(true);
});

it('logs and resolves when a drain hits an unexpected error', async () => {
  const context = await fixture();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  await sendConversation(context, 'scout', { content: 'Do the thing' });
  context.runtimeMaintenance.held = () => {
    throw new Error('Synthetic failure');
  };
  context.closing = false;
  await expect(drainConversationQueue(context)).resolves.toBeUndefined();
  expect(logged).toHaveBeenCalledTimes(1);
  seedFollowUp(context);
  context.runtimeMaintenance.held = () => false;
  context.taskPermissionsAllow = () => {
    throw new Error('Synthetic failure');
  };
  await expect(drainTasks(context)).resolves.toBeUndefined();
  context.closing = true;
  // The follow-up drain chains a chat drain, whose admission check hits the same failing hook.
  expect(logged.mock.calls.map(([line]) => String(line).split(':')[0])).toContain(
    'Queue drain failed (crew follow-ups)',
  );
});

/** A conversation lane whose head request is queued for one participant. */
const queuedLane = (context: CrewContext, title: string, roleId = 'scout') => {
  const thread = createConversation(context, { title, participants: [roleId] });
  queueState.saveRequest(
    context,
    {
      id: randomUUID(),
      threadId: thread.id,
      messageId: randomUUID(),
      content: `Synthetic request for ${title}`,
      attachments: [],
      createdAt: time,
      order: Date.now(),
      deliveries: [{ roleId, status: 'queued', runId: null, error: '' }],
    },
    false,
  );
  return { thread, lane: `conversation:${thread.id}` };
};
/** Lanes in order: an earlier lane whose admission awaits, the follow-up's lane, then the target. */
const lanesAroundFollowUp = async (earlier = true) => {
  const context = await fixture();
  if (earlier) queuedLane(context, 'Earlier');
  seedFollowUp(context);
  queueState.ensureQueue(context, 'scout');
  const target = queuedLane(context, 'Target').lane;
  return { context, target, followUp: 'conversation:scout' };
};
/** Admits the target while the earlier lane's admission is suspended, changing state meanwhile. */
const admitAcrossAwait = async (context: CrewContext, target: string, change: () => void) => {
  const entered = gateOf();
  const resume = gateOf();
  vi.mocked(requestProblem).mockImplementationOnce(async () => {
    entered.release();
    await resume.gate;
    return 'Synthetic earlier problem';
  });
  const result = queueMayStart(context, target, 'target-root');
  await entered.gate;
  change();
  resume.release();
  return result;
};
const available = (on: boolean) => [{ id: 'codex', available: on }] as CrewContext['runtimes'];

it('serves a ready follow-up lane ahead of a later target lane', async () => {
  const { context, target, followUp } = await lanesAroundFollowUp(false);
  expect(await queueMayStart(context, target, 'target-root')).toBe(false);
  expect(await queueMayStart(context, followUp, 'parent')).toBe(true);
});

it('judges follow-ups with the state current after an earlier lane’s admission await', async () => {
  const off = await lanesAroundFollowUp();
  expect(
    await admitAcrossAwait(off.context, off.target, () => {
      off.context.runtimes = available(false);
    }),
  ).toBe(true);
  const on = await lanesAroundFollowUp();
  on.context.runtimes = available(false);
  expect(
    await admitAcrossAwait(on.context, on.target, () => {
      on.context.runtimes = available(true);
    }),
  ).toBe(false);
  const configuring = await lanesAroundFollowUp();
  expect(
    await admitAcrossAwait(configuring.context, configuring.target, () =>
      configuring.context.configuring.add('writer'),
    ),
  ).toBe(true);
  const configured = await lanesAroundFollowUp();
  configured.context.configuring.add('writer');
  expect(
    await admitAcrossAwait(configured.context, configured.target, () =>
      configured.context.configuring.delete('writer'),
    ),
  ).toBe(false);
  const override = await lanesAroundFollowUp();
  const writer = override.context.board.get<Conversation>('conversation', 'writer');
  expect(
    await admitAcrossAwait(override.context, override.target, () =>
      override.context.board.record(
        'conversation',
        { ...writer, configurations: { writer: { runtime: 'claude-code' } } },
        'user',
        'Synthetic runtime override',
      ),
    ),
  ).toBe(true);
});

/**
 * Real drains with one free slot. Lanes: an Evaluate fit lane whose admission reads the Profile
 * (it has no notes, so it never starts), the follow-up's lane, then the target. The read made while
 * admitting the target is held, and `change` runs during it.
 */
const drainAcrossProfileRead = async (
  setup: (context: CrewContext) => void,
  change: (context: CrewContext) => void,
) => {
  const context = await fixture();
  context.board.record('queue_settings', { id: 'workspace', concurrency: 1 }, 'user', 'Fixture');
  const card = context.board.createCard({
    company: 'Fictional',
    title: 'Analyst',
    description: '',
    url: '',
    location: '',
    salary: '',
    tags: [],
  });
  saveApplicationContext(
    context.board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: {
        companyContext: 'Fictional analytics company.',
        responsibilities: ['Build fictional reports.'],
        qualifications: ['Fictional experience.'],
        constraints: [],
      },
      requirements: [],
      flagged: [],
    },
    false,
  );
  enqueueBoardAction(context, { cardId: card.id, action: 'fit' });
  seedFollowUp(context);
  queueState.ensureQueue(context, 'scout');
  const target = queuedLane(context, 'Target');
  setup(context);
  const launched: string[] = [];
  vi.mocked(context.startChatRun).mockImplementation(async (roleId, _content, cardId, threadId) => {
    const run: Run = {
      id: randomUUID(),
      cardId: cardId ?? null,
      roleId,
      runtime: 'codex',
      status: 'running',
      message: 'Synthetic launch',
      startedAt: time,
      finishedAt: null,
      mode: 'chat',
      threadId: threadId ?? null,
    };
    context.board.record('run', run, 'orchestrator', 'Synthetic launch');
    launched.push(threadId === target.thread.id ? 'target' : `${roleId}:${threadId}`);
    return run;
  });
  const entered = gateOf();
  const resume = gateOf();
  let reads = 0;
  vi.mocked(readProfile).mockImplementation(async () => {
    // The drain's own check of the fit lane comes first; the second read admits the target.
    if (++reads === 2) {
      entered.release();
      await resume.gate;
    }
    return [];
  });
  try {
    context.closing = false;
    const drain = drainConversationQueue(context);
    await entered.gate;
    change(context);
    resume.release();
    await drain;
    await drainTasks(context);
  } finally {
    context.closing = true;
    vi.mocked(readProfile).mockReset();
  }
  return launched;
};

it('launches the lane the real drains admit when state changes during a held Profile read', async () => {
  const writerThread = (context: CrewContext) =>
    context.board.get<Conversation>('conversation', 'writer');
  expect(
    await drainAcrossProfileRead(
      () => {},
      (context) => context.configuring.add('writer'),
    ),
  ).toEqual(['target']);
  expect(
    await drainAcrossProfileRead(
      (context) => context.configuring.add('writer'),
      (context) => context.configuring.delete('writer'),
    ),
  ).toEqual(['writer:writer']);
  expect(
    await drainAcrossProfileRead(
      () => {},
      (context) =>
        context.board.record(
          'conversation',
          { ...writerThread(context), configurations: { writer: { runtime: 'claude-code' } } },
          'user',
          'Synthetic runtime override',
        ),
    ),
  ).toEqual(['target']);
});

it('ignores the runtime override of a deleted follow-up conversation', async () => {
  const { context, target } = await lanesAroundFollowUp(false);
  const writer = context.board.get<Conversation>('conversation', 'writer');
  context.board.record(
    'conversation',
    { ...writer, configurations: { writer: { runtime: 'claude-code' } }, deletedAt: time },
    'user',
    'Synthetic deleted override',
  );
  expect(await queueMayStart(context, target, 'target-root')).toBe(false);
});

it('lets a follow-up whose permission check fails block only its own lane', async () => {
  const context = await fixture();
  const target = queuedLane(context, 'Target').lane;
  seedFollowUp(context);
  queueState.ensureQueue(context, 'scout');
  context.taskPermissionsAllow = () => {
    throw new Error('role not found.');
  };
  expect(await queueMayStart(context, target, 'target-root')).toBe(true);
  queueState.patchQueue(context, 'conversation:scout', { order: 0 });
  await expect(queueMayStart(context, target, 'target-root')).rejects.toThrow('role not found.');
});

it('launches an eligible follow-up from the task drain', async () => {
  const context = await fixture();
  seedFollowUp(context);
  vi.mocked(context.startChatRun).mockImplementationOnce(async () => {
    const saved: Run = {
      id: 'run-follow-up',
      cardId: null,
      roleId: 'writer',
      runtime: 'codex',
      status: 'running',
      message: 'Synthetic follow-up run',
      startedAt: time,
      finishedAt: null,
      mode: 'chat',
      threadId: 'writer',
      taskId: 'follow-up',
    };
    context.board.record('run', saved, 'orchestrator', 'Synthetic follow-up run');
    return saved;
  });
  context.closing = false;
  await drainTasks(context);
  context.closing = true;
  expect(context.startChatRun).toHaveBeenCalledTimes(1);
  expect(vi.mocked(context.startChatRun).mock.calls[0]?.slice(0, 4)).toEqual([
    'writer',
    'Synthetic follow-up',
    null,
    'writer',
  ]);
  expect(storedTask(context).status).toBe('running');
});

/** `queueMayStart` as of 37609c25, kept to compare the lane index with the original scan. */
const originalQueueMayStart = async (context: CrewContext, id: string, root: string) => {
  const active = queueState.activeQueues(context);
  if (active.get(id)?.has(root)) return true;
  const roles = context.board.list<Role>('role');
  const tasks = tasksWithStatus(context, ['queued']);
  for (const queue of context.board
    .list<WorkQueue>('work_queue')
    .sort((a, b) => a.order - b.order)) {
    if (
      active.has(queue.id) ||
      queue.paused ||
      queueState.queueWaiting(context, queue.id) ||
      queue.id.startsWith('routine:')
    )
      continue;
    const head = queueState.queueRequests(context, queue.id)[0];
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
        queueState.taskLane(context, task) === queue.id &&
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

it('admits the same lanes as the original scan across a large fictional board', async () => {
  const context = await fixture();
  const roles = ['scout', 'writer', 'reviewer'];
  for (let index = 0; index < 36; index++) {
    const { thread, lane } = queuedLane(context, `Lane ${index}`, roles[index % 3]);
    if (index % 7 === 3) queueState.patchQueue(context, lane, { paused: true, reason: 'Held' });
    if (index % 9 === 5)
      context.board.record(
        'conversation',
        { ...thread, configurations: { [roles[index % 3]]: { runtime: 'claude-code' } } },
        'user',
        'Synthetic override',
      );
    const parent: Run = {
      id: `parent-${index}`,
      cardId: null,
      roleId: 'scout',
      runtime: 'codex',
      status: index % 5 === 0 ? 'running' : 'completed',
      message: 'Synthetic parent',
      startedAt: time,
      finishedAt: time,
      mode: 'chat',
      threadId: thread.id,
    };
    context.board.record('run', parent, 'user', 'Synthetic parent');
    if (index % 4 === 1)
      context.board.record(
        'task',
        {
          id: `task-${index}`,
          parentRunId: parent.id,
          rootRunId: parent.id,
          roleId: roles[(index + 1) % 3],
          cardId: null,
          mode: 'chat',
          trigger: 'message',
          threadId: roles[(index + 1) % 3],
          content: 'Synthetic follow-up',
          status: 'queued',
          runId: null,
          error: '',
          createdAt: time,
        } satisfies AgentTask,
        'scout',
        'Synthetic follow-up',
      );
    if (index % 11 === 6)
      context.board.record(
        'user_input',
        {
          id: `question-${index}`,
          threadId: thread.id,
          sourceThreadId: thread.id,
          roleId: 'scout',
          runId: parent.id,
          messageId: `question-message-${index}`,
          cardId: null,
          question: 'Synthetic question',
          reason: '',
          continuationNotes: '',
          options: [],
          multiSelect: false,
          createdAt: time,
          status: 'pending',
        } satisfies UserInputRequest,
        'scout',
        'Synthetic question',
      );
  }
  const compare = async (state: string) => {
    const lanes = context.board.list<WorkQueue>('work_queue').map((queue) => queue.id);
    for (const lane of [...lanes, 'conversation:absent'])
      for (const root of ['target-root', `parent-${lanes.indexOf(lane)}`])
        expect(await queueMayStart(context, lane, root), `${state} ${lane}`).toBe(
          await originalQueueMayStart(context, lane, root),
        );
  };
  await compare('pristine');
  context.runtimes = available(false);
  await compare('runtimes unavailable');
  context.runtimes = available(true);
  const queues = context.board.list<WorkQueue>('work_queue');
  for (let index = 0; index < queues.length; index += 4)
    queueState.patchQueue(context, queues[index]!.id, { paused: true, reason: 'Held' });
  queuedLane(context, 'Newest ready lane');
  await compare('newest ready lane');
});

it('answers a board action before its drain starts, then drains once', async () => {
  onTestFinished(cleanup);
  const { daemon, request } = await setup();
  const context = (daemon.service as unknown as { context: CrewContext }).context;
  const card = daemon.service.createCard({ company: 'Fictional Order', title: 'Engineer' });
  let response: ServerResponse | undefined;
  const capture = (incoming: IncomingMessage, outgoing: ServerResponse) => {
    if (incoming.url === '/api/queue/actions') response = outgoing;
  };
  daemon.http.prependListener('request', capture);
  onTestFinished(() => void daemon.http.off('request', capture));
  // Ordering, not timing: when the drain starts, the whole 202 has already been handed to the socket.
  const answered: boolean[] = [];
  context.drainConversationQueue = vi.fn(async () => {
    answered.push(response?.writableEnded === true);
  });
  const queued = await request<ChatRequest>('/queue/actions', 'POST', {
    cardId: card.id,
    action: 'fit',
  });
  expect(queued.response.status).toBe(202);
  expect(context.board.get<ChatRequest>('chat_request', queued.result.id).boardAction).toBe('fit');
  await vi.waitFor(() => expect(context.drainConversationQueue).toHaveBeenCalledOnce());
  expect(answered).toEqual([true]);
  await new Promise((resolve) => setImmediate(resolve));
  expect(context.drainConversationQueue).toHaveBeenCalledOnce();
});
