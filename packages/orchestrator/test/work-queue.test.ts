import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adapters } from '@pitchcrew/adapters';
import type {
  ChatContext,
  ChatResult,
  ChatRequest,
  Conversation,
  WorkspaceQueue,
  UserInputRequest,
  AgentTask,
  Run,
} from '@pitchcrew/core';
import type { CrewContext } from '../src/crew/types.ts';
import { setup, cleanup, waitForSnapshot } from './helpers/daemon.ts';
import { confirmFixtureJob } from '../../board/test/fixtures/application-context.ts';
import { Board } from '@pitchcrew/board';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConversation, migrateConversations } from '../src/crew/conversations.ts';
import { addMessage } from '../src/crew/chat.ts';
import { drainTasks } from '../src/crew/tasks.ts';
import { drainConversationQueue, sendConversation } from '../src/crew/conversation-queue.ts';
import { tickRoutines } from '../src/crew/routines/scheduler.ts';
import { updateQueue } from '../src/crew/queue/commands.ts';
import { ensureQueue } from '../src/crew/queue/state.ts';
import { stopConversationWork } from '../src/crew/queue/stop.ts';
import { cancelRun } from '../src/crew/workflow.ts';

vi.mock('../src/crew/conversation-queue.ts', async (original) => {
  const actual = await original<typeof import('../src/crew/conversation-queue.ts')>();
  return { ...actual, drainConversationQueue: vi.fn(actual.drainConversationQueue) };
});
const held = () => {
  const turns: { context: ChatContext; complete: () => void; fail: () => void }[] = [];
  vi.spyOn(adapters.demo, 'chat').mockImplementation(
    (context) =>
      new Promise<ChatResult>((resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(new Error('Cancelled.')), {
          once: true,
        });
        turns.push({
          context,
          complete: () => resolve({ reply: 'Done.' }),
          fail: () => reject(new Error('Fixture failure.')),
        });
      }),
  );
  return turns;
};

afterEach(cleanup);
/** Holds conversation drains for one test; the mock returns to the real drain afterwards. */
const heldDrains = () => {
  vi.mocked(drainConversationQueue).mockResolvedValue();
  onTestFinished(() => {
    vi.mocked(drainConversationQueue).mockReset();
  });
};

const boards: { board: Board; directory: string; context: CrewContext }[] = [];
afterEach(async () => {
  for (const { board, directory, context } of boards.splice(0)) {
    context.closing = true;
    board.close();
    await rm(directory, { recursive: true, force: true });
  }
});
const time = '2026-11-11T00:00:00.000Z';
/** A board and crew context without a daemon; nothing launches unless a test stubs it. */
const queueFixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-work-queue-'));
  const board = new Board(join(directory, 'board.sqlite'));
  const context = {
    directory,
    board,
    closing: true,
    initializing: false,
    scheduling: false,
    profileWriting: false,
    draining: false,
    drainAgain: false,
    configuring: new Set(),
    taskPermissionsAllow: () => true,
    runtimes: [{ id: 'codex', available: true }],
    runtimeMaintenance: {
      refreshOnRetry: vi.fn(async () => {}),
      held: () => false,
      isUpdating: () => false,
      pruneLimits: () => {},
      recover: async () => {},
    },
    skills: () => [],
    publishChat: () => {},
    queueReservations: new Map(),
    queueChains: new Map(),
    controllers: new Map(),
    streamingMessages: new Map(),
    deepReviewExecutions: new Map(),
    startChatRun: vi.fn(),
    startRun: vi.fn(),
  } as unknown as CrewContext;
  boards.push({ board, directory, context });
  context.addMessage = (...args) => addMessage(context, ...args);
  context.drainTasks = () => drainTasks(context);
  context.drainConversationQueue = () => drainConversationQueue(context);
  context.cancelRun = (id) => cancelRun(context, id);
  board.seedRoles('codex', true);
  migrateConversations(context);
  return context;
};
const saveRun = (context: CrewContext, id: string, patch: Partial<Run>) =>
  context.board.record(
    'run',
    {
      id,
      cardId: null,
      roleId: 'scout',
      runtime: 'codex',
      status: 'completed',
      message: 'Synthetic run',
      startedAt: time,
      finishedAt: time,
      mode: 'chat',
      threadId: 'scout',
      ...patch,
    } satisfies Run,
    'orchestrator',
    'Synthetic run',
  );
const controlled = (context: CrewContext, id: string) => {
  const controller = new AbortController();
  context.controllers.set(id, controller);
  return controller.signal;
};
const streamed = (context: CrewContext, id: string) =>
  context.streamingMessages.set(id, {
    id: `${id}-stream`,
    threadId: 'scout',
    from: 'scout',
    to: 'user',
    content: 'Synthetic partial reply',
    cardId: null,
    runId: id,
    createdAt: time,
  });

it('rejects moving a running lane and stops every controlled or streaming run in its chain', async () => {
  const context = await queueFixture();
  const lane = ensureQueue(context, 'scout').id;
  saveRun(context, 'root', { status: 'running', finishedAt: null });
  saveRun(context, 'terminal', { rootRunId: 'root', threadId: 'writer' });
  saveRun(context, 'streaming', { rootRunId: 'root', threadId: 'reviewer' });
  saveRun(context, 'unrelated', { status: 'running', finishedAt: null, threadId: 'writer' });
  const root = controlled(context, 'root');
  const terminal = controlled(context, 'terminal');
  const unrelated = controlled(context, 'unrelated');
  streamed(context, 'streaming');
  streamed(context, 'unrelated');
  expect(() => updateQueue(context, lane, { action: 'move', beforeId: null })).toThrow(
    'Running queues cannot be reordered.',
  );
  updateQueue(context, lane, { action: 'stop' });
  expect([root.aborted, terminal.aborted, unrelated.aborted]).toEqual([true, true, false]);
  expect([...context.streamingMessages.keys()]).toEqual(['unrelated']);
});

it('stops chain runs in other threads from a job lane and from a conversation lane', async () => {
  const context = await queueFixture();
  const job = createConversation(context, { title: 'Job chat', participants: ['scout'] });
  context.board.record('conversation', { ...job, cardId: 'job' }, 'user', 'Attach a job');
  saveRun(context, 'job-root', { cardId: 'job', threadId: job.id });
  saveRun(context, 'job-child', { rootRunId: 'job-root', threadId: 'writer', status: 'running' });
  saveRun(context, 'chat-root', { threadId: 'scout' });
  saveRun(context, 'chat-child', {
    rootRunId: 'chat-root',
    threadId: 'reviewer',
    status: 'running',
  });
  const jobChild = controlled(context, 'job-child');
  const chatChild = controlled(context, 'chat-child');
  stopConversationWork(context, job.id);
  expect([jobChild.aborted, chatChild.aborted]).toEqual([true, false]);
  stopConversationWork(context, 'scout');
  expect(chatChild.aborted).toBe(true);
});

it('runs one conversation drain per scheduler pass, and one itself when a task drain is busy', async () => {
  const context = await queueFixture();
  vi.mocked(context.startChatRun).mockResolvedValue({ id: 'launched' } as Run);
  await sendConversation(context, 'scout', { content: 'Synthetic queued message' });
  context.runtimes = [{ id: 'codex', available: false }] as CrewContext['runtimes'];
  context.closing = false;
  vi.mocked(drainConversationQueue).mockClear();
  expect(await tickRoutines(context)).toBe(true);
  await vi.waitFor(() => expect(context.draining).toBe(false));
  expect(drainConversationQueue).toHaveBeenCalledTimes(1);
  context.runtimes = [{ id: 'codex', available: true }] as CrewContext['runtimes'];
  context.draining = true;
  await tickRoutines(context);
  expect(context.drainAgain).toBe(true);
  expect(context.startChatRun).toHaveBeenCalledTimes(1);
  context.closing = true;
});

it('creates missing lanes for persisted requests in request insertion order', async () => {
  const context = await queueFixture();
  context.runtimes = [{ id: 'codex', available: false }] as CrewContext['runtimes'];
  const threads = ['First', 'Second'].map(
    (title) => createConversation(context, { title, participants: ['scout'] }).id,
  );
  for (const threadId of threads)
    context.board.record(
      'chat_request',
      {
        id: randomUUID(),
        threadId,
        messageId: randomUUID(),
        content: 'Synthetic recovered request',
        attachments: [],
        createdAt: time,
        order: 1,
        deliveries: [{ roleId: 'scout', status: 'queued', runId: null, error: '' }],
      } satisfies ChatRequest,
      'user',
      'Synthetic request',
    );
  context.closing = false;
  await drainConversationQueue(context);
  context.closing = true;
  const order = (threadId: string) =>
    context.board.get<import('@pitchcrew/core').WorkQueue>('work_queue', `conversation:${threadId}`)
      .order;
  expect(order(threads[0]!)).toBeLessThan(order(threads[1]!));
});
it('runs five independent conversations through the same agent and honors manual global priority', async () => {
  const { request } = await setup();
  const turns = held();
  const threads: Conversation[] = [];
  for (let i = 0; i < 7; i++) {
    const thread = (
      await request<Conversation>('/conversations', 'POST', {
        title: `Topic ${i}`,
        participants: ['scout'],
      })
    ).result;
    threads.push(thread);
    await request(`/conversations/${thread.id}/messages`, 'POST', { content: `Request ${i}` });
  }
  await vi.waitFor(() => expect(turns).toHaveLength(5));
  const queues = (await request<WorkspaceQueue>('/queue')).result;
  expect(queues.active).toBe(5);
  expect(queues.queues).toHaveLength(7);
  await request(`/queue/${encodeURIComponent(`conversation:${threads[6].id}`)}`, 'PUT', {
    action: 'move',
    beforeId: `conversation:${threads[5].id}`,
  });
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(6));
  expect(turns[5].context.request).toBe('Request 6');
  for (const turn of turns) turn.complete();
  await vi.waitFor(() => expect(turns).toHaveLength(7));
  turns[6].complete();
});
it('serializes every attached conversation for one job while other jobs use the same agent in parallel', async () => {
  const { daemon, request } = await setup();
  const turns = held();
  const makeCard = (name: string) =>
    daemon.service.board.createCard({
      company: name,
      title: 'Engineer',
      description: 'Fixture',
      url: '',
      location: '',
      salary: '',
      tags: [],
    });
  const a = makeCard('A'),
    b = makeCard('B');
  const threads: Conversation[] = [];
  for (const [name, card] of [
    ['A1', a],
    ['A2', a],
    ['B', b],
  ] as const) {
    const thread = (
      await request<Conversation>('/conversations', 'POST', {
        title: name,
        participants: ['scout'],
        cardId: card.id,
      })
    ).result;
    threads.push(thread);
    await request(`/conversations/${thread.id}/messages`, 'POST', { content: name });
  }
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns.map((t) => t.context.request).sort()).toEqual(['A1', 'B']);
  turns.find((t) => t.context.request === 'A1')!.complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('A2');
  expect(
    (await request<WorkspaceQueue>('/queue')).result.queues.filter((q) => q.cardId === a.id),
  ).toHaveLength(1);
  turns.find((t) => t.context.request === 'B')!.complete();
  turns[2].complete();
});
it('pauses a failed queue without blocking another conversation and retries only on explicit request', async () => {
  const { request } = await setup();
  const turns = held();
  const a = (
    await request<Conversation>('/conversations', 'POST', { title: 'A', participants: ['scout'] })
  ).result;
  const b = (
    await request<Conversation>('/conversations', 'POST', { title: 'B', participants: ['scout'] })
  ).result;
  const first = (
    await request<ChatRequest>(`/conversations/${a.id}/messages`, 'POST', { content: 'Fail me' })
  ).result;
  await request(`/conversations/${a.id}/messages`, 'POST', { content: 'After failure' });
  await request(`/conversations/${b.id}/messages`, 'POST', { content: 'Independent' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const failedTurn = turns.find((t) => t.context.request === 'Fail me')!;
  const independentTurn = turns.find((t) => t.context.request === 'Independent')!;
  failedTurn.fail();
  await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.threadId === a.id && q.paused) === true,
  );
  expect(turns).toHaveLength(2);
  expect(independentTurn.context.signal.aborted).toBe(false);
  await request(`/chat-requests/${first.id}`, 'PUT', { action: 'resume' });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('Fail me');
  turns[2].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(4));
  expect(turns[3].context.request).toBe('After failure');
  independentTurn.complete();
  turns[3].complete();
});
it('rejects invalid stage reordering, deduplicates shortcuts and permits explicit repeated stages', async () => {
  const { daemon, request } = await setup();
  const card = daemon.service.board.createCard({
    company: 'Sequence',
    title: 'Engineer',
    description: 'Fixture',
    url: '',
    location: '',
    salary: '',
    tags: [],
  });
  const draft = (
    await request<ChatRequest>('/queue/actions', 'POST', { cardId: card.id, action: 'draft' })
  ).result;
  const reviewInput = { cardId: card.id, action: 'review' };
  const fresh = await request<ChatRequest>('/queue/actions', 'POST', reviewInput);
  const review = fresh.result;
  expect(fresh.response.headers.get('x-pitchcrew-action-reused')).toBeNull();
  const reused = await request<ChatRequest>('/queue/actions', 'POST', reviewInput);
  expect(reused.response.status).toBe(202);
  expect(reused.response.headers.get('x-pitchcrew-action-reused')).toBe('1');
  expect(reused.result.id).toBe(review.id);
  const explicit = await request<ChatRequest>('/queue/actions', 'POST', {
    ...reviewInput,
    repeat: true,
  });
  expect(explicit.response.headers.get('x-pitchcrew-action-reused')).toBeNull();
  const repeated = explicit.result;
  expect(repeated.id).not.toBe(review.id);
  const invalid = await request(`/queue/requests/${review.id}/order`, 'PUT', {
    beforeId: draft.id,
  });
  expect(invalid.response.status).toBe(400);
  expect(
    (await request<WorkspaceQueue>('/queue')).result.queues[0].requests.map((r) => r.id),
  ).toEqual([draft.id, review.id, repeated.id]);
  daemon.service.board.rebuild();
  expect((await request<WorkspaceQueue>('/queue')).result.queues[0].requests[0].id).toBe(draft.id);
});

it('holds missing Profile prerequisites without failure and uses notes saved while the action waits', async () => {
  const { daemon, request } = await setup();
  const inputs: Parameters<typeof adapters.demo.run>[0][] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation((context) => {
    inputs.push(context);
    return new Promise((_resolve, reject) => {
      context.signal.addEventListener('abort', () => reject(new Error('Cancelled.')), {
        once: true,
      });
    });
  });
  const card = daemon.service.createCard({ company: 'Current inputs', title: 'Engineer' });
  daemon.service.board.move(card.id, 'shortlisted', 'user');
  confirmFixtureJob(daemon.service.board, card.id);
  const queued = daemon.service.queueBoardAction({ cardId: card.id, action: 'draft' });
  await vi.waitFor(() => expect(daemon.service.queue().queues[0].reason).toContain('Profile'));
  expect(
    daemon.service.board.get<ChatRequest>('chat_request', queued.id).deliveries[0].status,
  ).toBe('queued');
  expect(daemon.service.queue()).toMatchObject({ active: 0, queues: [{ paused: false }] });
  await request('/profile', 'PUT', {
    name: 'profile.md',
    content: '# Fictional Candidate\n\n- Built accessible React interfaces.',
  });
  await daemon.service.tickRoutines();
  await vi.waitFor(() => expect(inputs).toHaveLength(1));
  expect(inputs[0].profile[0].content).toContain('Built accessible React interfaces.');
  expect(daemon.service.board.list<Run>('run')[0].profileDigest).toMatch(/^[a-f0-9]{64}$/);
});

it('releases capacity for a question and puts its answered continuation behind older ready work', async () => {
  const { daemon, request } = await setup();
  daemon.service.configureQueue({ concurrency: 1 });
  const turns = held();
  const threads = ['Question', 'Older', 'Newer'].map((title) =>
    daemon.service.createConversation({ title, participants: ['scout'] }),
  );
  await request(`/conversations/${threads[0].id}/messages`, 'POST', { content: 'Ask me' });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const question = (
    await daemon.service.agentCall(turns[0].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project?',
    })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs.some((r) => r.status === 'waiting'));
  await request(`/conversations/${threads[1].id}/messages`, 'POST', { content: 'Older work' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  await request(`/conversations/${threads[2].id}/messages`, 'POST', { content: 'Newer work' });
  await request(`/user-input/${question.id}/answer`, 'POST', { text: 'Scheduling' });
  expect((await request<WorkspaceQueue>('/queue')).result.active).toBe(1);
  expect(turns).toHaveLength(2);
  turns[1].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('Newer work');
  turns[2].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(4));
  expect(turns[3].context.request).toContain('Answer: Scheduling');
  turns[3].complete();
});

it('stops only the selected job and resumes its remaining requests without restarting cancelled work', async () => {
  const { daemon, request } = await setup();
  const turns = held();
  const jobs = ['A', 'B'].map((company) =>
    daemon.service.createCard({ company, title: 'Engineer' }),
  );
  const threads = jobs.map((card) =>
    daemon.service.createConversation({
      title: card.company,
      participants: ['scout'],
      cardId: card.id,
    }),
  );
  await request(`/conversations/${threads[0].id}/messages`, 'POST', { content: 'A current' });
  await request(`/conversations/${threads[0].id}/messages`, 'POST', { content: 'A next' });
  await request(`/conversations/${threads[1].id}/messages`, 'POST', { content: 'B current' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  await request(`/queue/${encodeURIComponent(`job:${jobs[0].id}`)}`, 'PUT', { action: 'stop' });
  expect(turns.find((t) => t.context.request === 'A current')!.context.signal.aborted).toBe(true);
  expect(turns.find((t) => t.context.request === 'B current')!.context.signal.aborted).toBe(false);
  await waitForSnapshot(request, (s) =>
    s.runs.some((r) => r.cardId === jobs[0].id && r.status === 'cancelled'),
  );
  await request(`/queue/${encodeURIComponent(`job:${jobs[0].id}`)}`, 'PUT', { action: 'resume' });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('A next');
  turns.find((t) => t.context.request === 'B current')!.complete();
  turns[2].complete();
});
it('keeps a failed delegated follow-up in its initiating queue and exposes an explicit retry', async () => {
  const { daemon, request } = await setup();
  const turns = held();
  const job = daemon.service.createCard({ company: 'Follow-up', title: 'Engineer' });
  const thread = daemon.service.createConversation({
    title: 'Follow-up',
    participants: ['scout'],
    cardId: job.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', { content: 'Initial action' });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  await daemon.service.agentCall(turns[0].context.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
    roleId: 'writer',
    content: 'Delegated work',
    mode: 'chat',
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', { content: 'Next user action' });
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  turns[1].fail();
  const failed = await waitForSnapshot(
    request,
    (s) =>
      s.queue?.queues.some(
        (q) => q.cardId === job.id && q.tasks.some((t) => t.status === 'failed'),
      ) === true,
  );
  const queue = failed.queue!.queues.find((q) => q.cardId === job.id)!;
  expect(queue.paused).toBe(true);
  expect(turns).toHaveLength(2);
  expect(
    (await request(`/queue/${encodeURIComponent(queue.id)}`, 'PUT', { action: 'resume' })).response
      .status,
  ).toBe(400);
  await request(`/queue/${encodeURIComponent(queue.id)}`, 'PUT', {
    action: 'retry-follow-up',
    taskId: queue.tasks.find((t) => t.status === 'failed')!.id,
  });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('Delegated work');
  turns[2].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(4));
  expect(turns[3].context.request).toBe('Next user action');
  turns[3].complete();
});
it('keeps a follow-up completed when its turn finishes before the launch returns', async () => {
  const { daemon, request } = await setup();
  const turns = held();
  const context = (daemon.service as unknown as { context: CrewContext }).context;
  const start = context.startChatRun;
  // Hold the launch until the turn has finished and settled its task, as a very fast turn can.
  context.startChatRun = async (...args) => {
    const run = await start(...args);
    if (!args[4]) return run;
    await vi.waitFor(() =>
      expect(turns.some((turn) => turn.context.role.id === 'writer')).toBe(true),
    );
    turns.find((turn) => turn.context.role.id === 'writer')!.complete();
    await vi.waitFor(() =>
      expect(context.board.get<AgentTask>('task', args[4]!.id).status).toBe('completed'),
    );
    return run;
  };
  await request('/conversations/scout/messages', 'POST', { content: 'Ask Writer.' });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  await daemon.service.agentCall(turns[0].context.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
    roleId: 'writer',
    content: 'Quick check',
    mode: 'chat',
  });
  const followUp = () =>
    context.board.list<AgentTask>('task').find((task) => task.roleId === 'writer')!;
  turns[0].complete();
  await vi.waitFor(() => expect(followUp().runId).toBeTruthy());
  // Give the launch's own write time to land after the turn settled.
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(followUp().status).toBe('completed');
  expect(context.board.get<Run>('run', followUp().runId!).status).toBe('completed');
});
it('replays saved ordering and capacity and pauses only requests interrupted at startup', async () => {
  const { daemon, request } = await setup();
  // Saved order and recovery are under test; a drain finishing a lane's work would reorder it.
  heldDrains();
  const a = daemon.service.createCard({ company: 'Recovery A', title: 'Engineer' }),
    b = daemon.service.createCard({ company: 'Recovery B', title: 'Engineer' });
  const first = daemon.service.queueBoardAction({ cardId: a.id, action: 'draft' });
  const second = daemon.service.queueBoardAction({ cardId: b.id, action: 'draft' });
  daemon.service.configureQueue({ concurrency: 3 });
  daemon.service.updateQueue(`job:${b.id}`, { action: 'move', beforeId: `job:${a.id}` });
  const saved = daemon.service.board.get<ChatRequest>('chat_request', first.id);
  const runId = 'interrupted-fixture';
  daemon.service.board.record(
    'chat_request',
    { ...saved, deliveries: saved.deliveries.map((d) => ({ ...d, status: 'running', runId })) },
    'system',
    'Interrupted fixture',
  );
  daemon.service.board.record(
    'run',
    {
      id: runId,
      requestId: first.id,
      rootRunId: first.id,
      threadId: first.threadId,
      cardId: a.id,
      roleId: 'writer',
      runtime: 'demo',
      status: 'running',
      message: 'Interrupted',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      mode: 'workflow',
    },
    'system',
    'Interrupted fixture',
  );
  await daemon.service.initialize(false);
  daemon.service.board.rebuild();
  const queue = (await request<WorkspaceQueue>('/queue')).result;
  expect(queue.concurrency).toBe(3);
  expect(queue.queues.find((q) => q.cardId === a.id)?.pauseKind).toBe('interrupted');
  expect(
    daemon.service.board.get<ChatRequest>('chat_request', second.id).deliveries[0].status,
  ).toBe('queued');
  expect(queue.queues[0].cardId).toBe(b.id);
});

it('preserves unstarted follow-ups and exposes an interrupted child in its original queue after restart', async () => {
  const { daemon } = await setup();
  const job = daemon.service.createCard({ company: 'Recovery chain', title: 'Engineer' });
  const request = daemon.service.queueBoardAction({ cardId: job.id, action: 'draft' });
  const parent: Run = {
    id: randomUUID(),
    threadId: request.threadId,
    cardId: job.id,
    roleId: 'writer',
    runtime: 'demo',
    status: 'completed',
    mode: 'chat',
    message: 'Parent complete',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  };
  daemon.service.board.record('run', parent, 'system', 'Completed parent fixture');
  const child: AgentTask = {
    id: randomUUID(),
    parentRunId: parent.id,
    rootRunId: parent.id,
    roleId: 'scout',
    cardId: job.id,
    mode: 'chat',
    trigger: 'invoke',
    threadId: request.threadId,
    content: 'Saved child',
    status: 'running',
    runId: randomUUID(),
    error: '',
    createdAt: new Date().toISOString(),
  };
  daemon.service.board.record(
    'run',
    {
      ...parent,
      id: child.runId!,
      roleId: 'scout',
      rootRunId: parent.id,
      taskId: child.id,
      status: 'running',
      finishedAt: null,
    },
    'system',
    'Interrupted child fixture',
  );
  daemon.service.board.record('task', child, 'system', 'Interrupted child task');
  const pending = { ...child, id: randomUUID(), runId: null, status: 'queued' as const };
  daemon.service.board.record('task', pending, 'system', 'Unstarted child task');
  await daemon.service.initialize(false);
  const queue = daemon.service.queue().queues.find((q) => q.cardId === job.id)!;
  expect(queue).toMatchObject({ paused: true, pauseKind: 'interrupted' });
  expect(queue.tasks.find((t) => t.id === child.id)?.status).toBe('failed');
  expect(queue.tasks.find((t) => t.id === pending.id)?.status).toBe('queued');
});

it('shows job-linked routines in their job queue and keeps job-free routines outside the view while sharing capacity', async () => {
  const { daemon, request } = await setup();
  daemon.service.configureQueue({ concurrency: 1 });
  const turns = held();
  const job = daemon.service.createCard({ company: 'Scheduled job', title: 'Engineer' });
  const thread = daemon.service.createConversation({
    title: 'Scheduled job',
    participants: ['scout'],
    cardId: job.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', { content: 'Current action' });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const schedule = {
    name: 'Attached routine',
    roleId: 'scout',
    content: 'Attached action',
    startAt: '2030-01-01T09:00:00Z',
    timezone: 'UTC',
  };
  const attached = daemon.service.saveRoutine({ ...schedule, cardId: job.id });
  const background = daemon.service.saveRoutine({
    ...schedule,
    name: 'Background routine',
    content: 'Background action',
  });
  const now = new Date('2030-01-01T09:01:00Z');
  await daemon.service.tickRoutines(now);
  const queued = daemon.service.queue();
  expect(queued.queues).toHaveLength(1);
  expect(queued.queues[0].requests.some((r) => r.routine?.routineId === attached.id)).toBe(true);
  expect(daemon.service.routines().find((r) => r.id === background.id)?.runCount).toBe(0);
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].context.request).toBe('Attached action');
  turns[1].complete();
  await waitForSnapshot(request, (s) => s.queue?.active === 0);
  await daemon.service.tickRoutines(now);
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toBe('Background action');
  expect(daemon.service.queue()).toMatchObject({ active: 1, background: 1, queues: [] });
  turns[2].complete();
});

it('orders new board action, delegation and routine requests after every saved order, including a future one', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  // Mixed history: empty and legacy orders, an interrupt placement, a lane moved into the future and
  // a pending legacy decimal string beyond it, which the lane comparator reads as a number.
  const future = Date.now() + 86_400_000;
  const legacy = String(future + 10_000);
  const insert = board.db.prepare('INSERT INTO entities(kind,id,json) VALUES (?,?,?)');
  for (const order of [null, 'legacy-order', -50, future, legacy]) {
    const id = randomUUID();
    const pending = order === legacy;
    insert.run(
      'chat_request',
      id,
      JSON.stringify({
        id,
        threadId: 'scout',
        messageId: randomUUID(),
        content: 'Historical fixture',
        attachments: [],
        createdAt: new Date().toISOString(),
        order,
        deliveries: pending ? [{ roleId: 'scout', status: 'queued', runId: null, error: '' }] : [],
      }),
    );
  }
  heldDrains();
  const card = daemon.service.createCard({ company: 'Order', title: 'Engineer' });
  const action = (
    await request<ChatRequest>('/queue/actions', 'POST', { cardId: card.id, action: 'fit' })
  ).result;
  const delegation = (
    await request<ChatRequest>('/conversations/scout/delegate', 'POST', {
      content: 'Compare fictional notes.',
      roleIds: ['writer'],
    })
  ).result;
  const { result: routine } = await request<{ id: string }>('/routines', 'POST', {
    name: 'Fictional job check',
    roleId: 'scout',
    content: 'Check the fictional job.',
    cardId: card.id,
    startAt: '2030-01-01T09:00:00Z',
    timezone: 'UTC',
    cron: null,
    intervalMinutes: null,
    maxRuns: null,
    endsAt: null,
    enabled: true,
  });
  await daemon.service.tickRoutines(new Date('2030-01-01T09:00:00Z'));
  const scheduled = board
    .list<ChatRequest>('chat_request')
    .find((item) => item.routine?.routineId === routine.id);
  const orders = [action.order, delegation.order, scheduled?.order];
  expect(orders.every((order) => typeof order === 'number' && order > Number(legacy))).toBe(true);
  expect(orders.every((order, index) => index === 0 || order! > orders[index - 1]!)).toBe(true);
});

it('projects holdsSlot from daemon activeQueues for launch reservations and waiting queues', async () => {
  const { daemon } = await setup();
  heldDrains();
  const a = daemon.service.createCard({ company: 'Reserved Co', title: 'Engineer' });
  const b = daemon.service.createCard({ company: 'Waiting Co', title: 'Designer' });
  const c = daemon.service.createCard({ company: 'Paused Co', title: 'Manager' });
  daemon.service.queueBoardAction({ cardId: a.id, action: 'fit' });
  daemon.service.queueBoardAction({ cardId: b.id, action: 'fit' });
  daemon.service.queueBoardAction({ cardId: c.id, action: 'fit' });
  const context = (daemon.service as unknown as { context: CrewContext }).context;
  updateQueue(context, `job:${c.id}`, { action: 'pause' });
  const reservationId = randomUUID();
  context.queueReservations.set(reservationId, {
    lane: `job:${a.id}`,
    root: reservationId,
    thread: `job:${a.id}`,
    role: 'scout',
  });
  try {
    const view = daemon.service.queue();
    const reserved = view.queues.find((queue) => queue.id === `job:${a.id}`);
    const waiting = view.queues.find((queue) => queue.id === `job:${b.id}`);
    const paused = view.queues.find((queue) => queue.id === `job:${c.id}`);
    expect(reserved?.state).toBe('ready');
    expect(reserved?.holdsSlot).toBe(true);
    expect(reserved?.checkingRuntimes).toBe(false);
    expect(waiting?.state).toBe('ready');
    expect(waiting?.holdsSlot).toBe(false);
    expect(waiting?.checkingRuntimes).toBe(false);
    expect(paused?.state).toBe('paused');
    expect(paused?.checkingRuntimes).toBe(false);
    context.runtimesPending = true;
    const pendingView = daemon.service.queue();
    expect(pendingView.queues.find((queue) => queue.id === `job:${b.id}`)?.checkingRuntimes).toBe(
      true,
    );
    expect(pendingView.queues.find((queue) => queue.id === `job:${c.id}`)?.checkingRuntimes).toBe(
      false,
    );
  } finally {
    context.runtimesPending = false;
    context.queueReservations.delete(reservationId);
  }
});
