import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type {
  AgentTask,
  Card,
  ChatContext,
  ChatMessage,
  ChatRequest,
  ChatResult,
  DeepReview,
  Role,
  Run,
  RunContext,
  WorkQueue,
} from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
import * as roles from '../src/crew/roles.ts';
import * as documents from '../src/quality/documents.ts';
import { cleanup, confirmFixtureApplication, setup, waitForSnapshot } from './helpers/daemon.ts';

const heldChat = () => {
  const turns: { context: ChatContext; complete: () => void }[] = [];
  vi.spyOn(adapters.demo, 'chat').mockImplementation(
    (context) =>
      new Promise<ChatResult>((resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(new Error('Cancelled.')), {
          once: true,
        });
        turns.push({
          context,
          complete: () => resolve({ reply: 'Queued the follow-ups.' }),
        });
      }),
  );
  return turns;
};

const shortlistedCard = async () => {
  const env = await setup();
  await env.request('/profile', 'PUT', { name: 'profile.md', content: 'Built React interfaces.' });
  const card = env.daemon.service.createCard({
    company: 'Antelope Systems',
    title: 'Engineer',
  });
  env.daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(env.request, card.id);
  return { ...env, card };
};

const draftedCard = async () => {
  const env = await shortlistedCard();
  const { card } = env;
  const writer = env.daemon.service.board.get<Role>('role', 'writer');
  env.daemon.service.board.move(card.id, 'drafting', 'orchestrator');
  await env.daemon.service.applyResult(card.id, writer, { role: 'writer', packet }, [
    { name: 'profile.md', content: 'Built React interfaces.' },
  ]);
  expect(env.daemon.service.board.get<Card>('card', card.id).state).toBe('in_review');
  return env;
};

const queueIsOpen = (snapshot: { queue?: { queues: { paused: boolean }[] } | null }) =>
  (snapshot.queue?.queues ?? []).every((queue) => !queue.paused);

afterEach(cleanup);

it.each(['before dispatch', 'during setup'])(
  'skips an isolated Writer when a newer packet is saved %s',
  async (when) => {
    const { daemon, request, card } = await draftedCard();
    const { board } = daemon.service;
    const turns = heldChat();
    vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
      reports: [],
      errors: [],
      warnings: [],
      repairable: [],
    });
    const run = vi.spyOn(adapters.demo, 'run').mockResolvedValue({ role: 'writer', packet });
    const thread = daemon.service.createConversation({
      title: 'Application work',
      participants: ['scout'],
      cardId: card.id,
    });
    await request(`/conversations/${thread.id}/messages`, 'POST', {
      content: 'Coordinate drafting.',
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await daemon.service.agentCall(turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
      roleId: 'writer',
      content: 'Revise the earlier packet.',
      mode: 'workflow',
    });
    const newer = { ...packet, note: 'Keep this saved rewrite.' };
    const saveNewerPacket = () =>
      board.updateCard(card.id, { packet: newer }, 'writer', 'Saved the newer packet');
    board.move(card.id, 'changes_requested', 'reviewer');
    if (when === 'during setup')
      vi.spyOn(roles, 'writeRunInstructions').mockImplementationOnce(async () => {
        saveNewerPacket();
      });
    else saveNewerPacket();
    board.rebuild();
    turns[0]!.complete();
    await expect
      .poll(() => board.list<AgentTask>('task')[0])
      .toMatchObject({
        status: 'cancelled',
        runId: null,
        error: expect.stringContaining('newer packet'),
      });
    expect(board.get<Card>('card', card.id).packet).toEqual(newer);
    expect(
      board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id)?.paused,
    ).toBe(false);
    expect(run).not.toHaveBeenCalled();
  },
);

it.each(['external answer', 'original user message'])(
  'handles a stale delegated correction quoting the %s in an externally answered conversation',
  async (source) => {
    const { daemon, request, card } = await draftedCard();
    const service = daemon.service;
    const { board } = service;
    const turns = heldChat();
    const group = service.createConversation({
      title: 'Application corrections',
      participants: ['scout', 'reviewer'],
      cardId: card.id,
    });
    const quote = 'Emphasize the React work.';
    const root = await service.sendConversation(group.id, { content: `@scout ${quote}` });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await service.agentCall(turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which change should Reviewer pass to Writer?',
    });
    const waiting = await waitForSnapshot(request, (s) =>
      s.runs.some((r) => r.status === 'waiting'),
    );
    const question = waiting.userInputs!.find((q) => q.status === 'pending')!;
    const answer = await service.externalCall('answer_question', {
      conversationId: group.id,
      questionId: question.id,
      text: quote,
    });
    const continuation = board.get<ChatRequest>('chat_request', String(answer.requestId));
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    await service.agentCall(turns[1]!.context.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
      conversationId: group.id,
      roleId: 'reviewer',
      mode: 'chat',
      content: 'Queue the correction.',
    });
    turns[1]!.complete();
    await vi.waitFor(() => expect(turns).toHaveLength(3));
    const reviewer = turns[2]!;
    const delegated = board.list<Run>('run').find((r) => r.roleId === 'reviewer')!;
    expect(delegated.rootRunId).toBe(root.id);
    expect(delegated.requestId).toBeUndefined();
    const external = source === 'external answer';
    const correction = await service.agentCall(
      reviewer.context.mcp.env.PITCHCREW_RUN_TOKEN,
      'quality',
      {
        input: {
          action: 'writing_correct',
          writerId: 'writer',
          scope: 'resume',
          messageId: external ? continuation.messageId : root.messageId,
          quote,
          preference: quote,
        },
      },
    );
    board.updateCard(
      card.id,
      { packet: { ...packet, note: 'Updated handoff.' } },
      'writer',
      'Saved a newer packet',
    );
    reviewer.complete();
    const settled = await waitForSnapshot(request, (s) =>
      s.tasks.some((t) => t.id === correction.taskId && t.status !== 'queued'),
    );
    expect(settled.tasks.find((t) => t.id === correction.taskId)).toMatchObject({
      status: external ? 'cancelled' : 'failed',
      error: expect.stringContaining(external ? 'newer packet' : 'Retry follow-up'),
      runId: null,
    });
    expect(settled.queue!.queues.some((q) => q.cardId === card.id && q.paused)).toBe(!external);
  },
);

it('drops stale external rewrite parts and lets Reviewer chat run without those parts in context', async () => {
  const { daemon, request, card } = await draftedCard();
  const { board } = daemon.service;
  const turns = heldChat();
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['scout', 'writer', 'reviewer'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@scout Coordinate the review.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const send = async (content: string) =>
    (await daemon.service.externalCall('send_message', { conversationId: thread.id, content }))
      .request as ChatRequest;
  const parts = [await send('@writer This is part 1 of 10 of the full rewrite.\n\nFirst part.')];
  for (let part = 2; part <= 10; part++)
    parts.push(await send(`@writer Part ${part} of 10.\n\nFictional rewrite instruction.`));
  const ordinary = await send('@writer Summarize the saved packet.');
  const review = await send('@reviewer Recheck the saved packet.');
  board.updateCard(
    card.id,
    { packet: { ...packet, note: 'Saved rewrite.' } },
    'writer',
    'Saved the newer packet',
  );
  const fresh = await send('@writer Part 1 of 2.\n\nA fresh relay for the current packet.');
  turns[0]!.complete();

  await vi.waitFor(() => expect(turns).toHaveLength(2));
  for (const part of parts)
    expect(board.get<ChatRequest>('chat_request', part.id).deliveries).toMatchObject([
      { status: 'cancelled', runId: null, error: expect.stringContaining('newer packet') },
    ]);
  expect(turns[1]!.context.request).toBe(ordinary.content);
  turns[1]!.complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2]!.context.request).toBe(review.content);
  expect(
    turns[2]!.context.messages.some((message) =>
      parts.some((part) => part.messageId === message.id),
    ),
  ).toBe(false);
  turns[2]!.complete();
  await vi.waitFor(() => expect(turns).toHaveLength(4));
  expect(turns[3]!.context.request).toBe(fresh.content);
  turns[3]!.complete();
  await expect
    .poll(() => board.get<ChatRequest>('chat_request', review.id).deliveries[0]?.status)
    .toBe('completed');
  expect(
    board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id)?.paused,
  ).toBe(false);
});

it('skips every queued Writer follow-up made stale by a draft and runs the Reviewer', async () => {
  const { daemon, request, card } = await shortlistedCard();
  const turns = heldChat();
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    reports: [],
    errors: [],
    warnings: [],
    repairable: [],
  });
  const run = vi
    .spyOn(adapters.demo, 'run')
    .mockImplementation(async (context) =>
      context.purpose === 'application-draft'
        ? { role: 'writer', packet }
        : { role: 'reviewer', passed: false, feedback: ['Lead with the React work.'] },
    );
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['scout'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: 'Coordinate drafting.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const token = turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN;
  for (let index = 0; index < 11; index++) {
    if (index === 6)
      await daemon.service.agentCall(token, 'invoke', {
        roleId: 'scout',
        mode: 'chat',
        content: 'Check the draft before continuing.',
      });
    await daemon.service.agentCall(token, 'invoke', {
      roleId: 'writer',
      content: `Draft request ${index + 1}`,
      mode: 'workflow',
    });
  }
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'reviewer',
    content: 'Review the saved packet.',
    mode: 'workflow',
  });
  const { board } = daemon.service;
  expect(board.list<AgentTask>('task').map((task) => task.status)).toEqual(
    Array(13).fill('queued'),
  );
  board.rebuild();
  turns[0]!.complete();

  const writerTasks = () =>
    board.list<AgentTask>('task').filter((task) => task.roleId === 'writer');
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(writerTasks().filter((task) => task.status === 'cancelled')).toHaveLength(5);
  turns[1]!.complete();
  await expect
    .poll(() => writerTasks().map(({ status, error }) => ({ status, error })), { timeout: 10_000 })
    .toEqual([
      { status: 'completed', error: '' },
      ...Array(10).fill({
        status: 'cancelled',
        error: 'The queued draft was skipped because the job status is in review.',
      }),
    ]);
  expect(
    writerTasks()
      .slice(1)
      .every((task) => task.runId === null),
  ).toBe(true);
  expect(
    board
      .list<ChatMessage>('message')
      .filter(
        (message) =>
          message.from === 'system' &&
          message.content === 'The queued draft was skipped because the job status is in review.',
      ),
  ).toHaveLength(1);
  await expect
    .poll(() => board.list<AgentTask>('task').find((task) => task.roleId === 'reviewer')?.status)
    .toBe('completed');
  expect(
    board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id)?.paused,
  ).toBe(false);
  expect(run.mock.calls.map(([context]) => context.purpose)).toEqual([
    'application-draft',
    'application-review',
  ]);
}, 20_000);

it('pauses the job queue if a Writer follow-up finds the job stranded in drafting', async () => {
  const { daemon, request, card } = await shortlistedCard();
  const { board } = daemon.service;
  const turns = heldChat();
  const run = vi.spyOn(adapters.demo, 'run');
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['scout'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: 'Coordinate drafting.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const token = turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN;
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'writer',
    content: 'Draft the packet.',
    mode: 'workflow',
  });
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'reviewer',
    content: 'Review the saved packet.',
    mode: 'workflow',
  });
  board.move(card.id, 'drafting', 'orchestrator');
  turns[0]!.complete();

  const reason =
    'The job is still marked as drafting. Move it to Changes requested, then retry the draft.';
  await expect
    .poll(() => board.list<AgentTask>('task').find((task) => task.roleId === 'writer'))
    .toMatchObject({ status: 'failed', error: reason, runId: null });
  expect(
    board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id),
  ).toMatchObject({ paused: true, pauseKind: 'failed', reason });
  expect(board.list<AgentTask>('task').find((task) => task.roleId === 'reviewer')).toMatchObject({
    status: 'queued',
    runId: null,
  });
  expect(run).not.toHaveBeenCalled();
});

it.each<{
  change: 'withdrawn' | 'setup failure' | 'stranded draft' | 'active draft';
  status: 'cancelled' | 'failed';
  error: string;
}>([
  {
    change: 'withdrawn',
    status: 'cancelled',
    error: 'The queued draft was skipped because the job status is withdrawn.',
  },
  { change: 'setup failure', status: 'failed', error: 'Could not write run instructions.' },
  {
    change: 'stranded draft',
    status: 'failed',
    error:
      'The job is still marked as drafting. Move it to Changes requested, then retry the draft.',
  },
  {
    change: 'active draft',
    status: 'failed',
    error:
      'Another run started drafting this job during setup. Wait for it to finish, then retry the draft.',
  },
])(
  'reports $change during Writer setup and marks the delivery $status',
  async ({ change, status, error }) => {
    const { daemon, request, card } = await shortlistedCard();
    const { board } = daemon.service;
    const run = vi.spyOn(adapters.demo, 'run');
    vi.spyOn(roles, 'writeRunInstructions').mockImplementationOnce(async () => {
      if (change === 'setup failure') throw new Error(error);
      if (change === 'withdrawn') {
        daemon.service.moveCard(card.id, 'withdrawn');
        return;
      }
      board.move(card.id, 'drafting', 'orchestrator');
      if (change === 'active draft') {
        const competingRun: Run = {
          id: 'competing-writer',
          cardId: card.id,
          roleId: 'writer',
          runtime: 'demo',
          status: 'running',
          mode: 'workflow',
          message: 'Drafting',
          startedAt: new Date().toISOString(),
          finishedAt: null,
        };
        board.record('run', competingRun, 'orchestrator', 'Fixture competing draft');
      }
    });
    const { response, result } = await request<ChatRequest>('/queue/actions', 'POST', {
      cardId: card.id,
      action: 'draft',
    });
    expect(response.status).toBe(202);
    await expect
      .poll(() => board.get<ChatRequest>('chat_request', result.id).deliveries[0])
      .toMatchObject({ status, error, runId: null });
    expect(
      board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id)?.paused,
    ).toBe(status === 'failed');
    expect(run).not.toHaveBeenCalled();
  },
);

it.each(['board', 'chat'])(
  'completes a deep review queued from %s on a card with changes requested',
  async (source) => {
    const { daemon, request, card } = await draftedCard();
    const { board } = daemon.service;
    board.move(card.id, 'changes_requested', 'reviewer');
    const thread = daemon.service.createConversation({
      title: 'Application work',
      participants: ['reviewer'],
      cardId: card.id,
    });
    const { response, result } =
      source === 'board'
        ? await request<ChatRequest>('/queue/actions', 'POST', {
            cardId: card.id,
            action: 'deep-review',
          })
        : await request<ChatRequest>(`/conversations/${thread.id}/messages`, 'POST', {
            content: '/hiring-panel',
          });
    expect(response.status).toBe(202);
    await expect
      .poll(() => board.get<ChatRequest>('chat_request', result.id).deliveries[0]?.status, {
        timeout: 10_000,
      })
      .toBe('completed');
    expect(board.list<DeepReview>('deep_review')).toMatchObject([
      { cardId: card.id, status: 'completed' },
    ]);
  },
  20_000,
);

it('runs a draft assigned to the Reviewer-seat agent when changes are requested', async () => {
  const { daemon, request, card } = await draftedCard();
  const { board } = daemon.service;
  board.move(card.id, 'changes_requested', 'reviewer');
  const run = vi.spyOn(adapters.demo, 'run').mockResolvedValue({ role: 'writer', packet });
  const { response, result } = await request<ChatRequest>('/queue/actions', 'POST', {
    cardId: card.id,
    action: 'draft',
    roleId: 'reviewer',
  });
  expect(response.status).toBe(202);
  await expect
    .poll(() => board.get<ChatRequest>('chat_request', result.id).deliveries[0]?.status)
    .toBe('completed');
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'application-draft' }));
  expect(board.get<Card>('card', card.id).state).toBe('in_review');
});

it('skips a Reviewer workflow on a card already in changes_requested without enqueueing or pausing', async () => {
  const { daemon, request, card } = await draftedCard();
  daemon.service.board.move(card.id, 'changes_requested', 'reviewer');
  const turns = heldChat();
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['writer', 'reviewer'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@writer Please revise the packet.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const token = turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN;
  expect(
    await daemon.service.agentCall(token, 'invoke', {
      roleId: 'reviewer',
      content: 'Review the saved packet.',
      mode: 'workflow',
    }),
  ).toMatchObject({
    skipped: true,
    delivered: false,
    note: 'The packet already has changes requested. This review was skipped.',
  });
  expect(daemon.service.board.list<AgentTask>('task')).toHaveLength(0);
  const writerTask = await daemon.service.agentCall(token, 'invoke', {
    roleId: 'writer',
    content: 'Revise the packet.',
    mode: 'workflow',
  });
  expect(writerTask).toHaveProperty('task');
  const launches: string[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context: RunContext) => {
    launches.push(context.purpose ?? context.role.id);
    return { role: 'writer', packet };
  });
  turns[0]!.complete();
  const snapshot = await waitForSnapshot(
    request,
    (s) =>
      s.tasks.some((task) => task.roleId === 'writer' && task.status === 'completed') &&
      queueIsOpen(s),
  );
  expect(launches).toEqual(['application-draft']);
  expect(queueIsOpen(snapshot)).toBe(true);
  expect(
    daemon.service.board.list<AgentTask>('task').every((task) => task.roleId !== 'reviewer'),
  ).toBe(true);
  expect(daemon.service.board.get<Card>('card', card.id).state).toBe('in_review');
}, 20_000);

it('skips a second Reviewer follow-up after changes are requested, and keeps the job queue moving', async () => {
  const { daemon, request, card } = await draftedCard();
  const turns = heldChat();
  const launches: string[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context: RunContext) => {
    launches.push(context.purpose ?? context.role.id);
    if (context.purpose === 'application-review')
      return { role: 'reviewer', passed: false, feedback: ['Lead with the React work.'] };
    return { role: 'writer', packet };
  });
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['writer', 'reviewer'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@writer Revise the packet, then have Reviewer re-review it.',
  });
  await vi.waitFor(() => expect(turns.length).toBeGreaterThanOrEqual(1));
  const token = turns[0]!.context.mcp.env.PITCHCREW_RUN_TOKEN;
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'reviewer',
    content: 'Review the saved packet.',
    mode: 'workflow',
  });
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'reviewer',
    content: 'Review the packet again.',
    mode: 'workflow',
  });
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'writer',
    content: 'Revise after the review.',
    mode: 'workflow',
  });
  for (const turn of turns) turn.complete();
  const snapshot = await waitForSnapshot(request, (s) => {
    const reviewers = s.tasks.filter((task) => task.roleId === 'reviewer');
    const writer = s.tasks.find((task) => task.roleId === 'writer');
    return (
      reviewers.length === 2 &&
      reviewers.some((task) => task.status === 'completed') &&
      reviewers.some((task) => task.status === 'cancelled') &&
      writer?.status === 'completed' &&
      queueIsOpen(s)
    );
  });
  const reviewers = snapshot.tasks.filter((task) => task.roleId === 'reviewer');
  expect(reviewers).toHaveLength(2);
  expect(reviewers.find((task) => task.status === 'completed')?.error).toBe('');
  expect(reviewers.find((task) => task.status === 'cancelled')?.error).toBe(
    'The packet already has changes requested. This review was skipped.',
  );
  expect(launches.filter((purpose) => purpose === 'application-review')).toHaveLength(1);
  expect(launches).toContain('application-draft');
  expect(daemon.service.board.get<Card>('card', card.id).state).toBe('in_review');
  expect(queueIsOpen(snapshot)).toBe(true);
}, 20_000);

it.each(['tags', 'source', 'delete'] as const)(
  'keeps a user %s edit saved while a fresh review is being set up',
  async (edit) => {
    const { daemon, request, card } = await draftedCard();
    const { board } = daemon.service;
    board.crewMove(
      { ...board.get<Card>('card', card.id), state: 'agreed' },
      'reviewer',
      'Fictional review passed',
    );
    let reached!: () => void;
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const instructions = roles.writeRunInstructions;
    vi.spyOn(roles, 'writeRunInstructions').mockImplementationOnce(async (...args) => {
      reached();
      await gate;
      return instructions(...args);
    });
    // The review holds until the daemon closes, so the started run stays observable.
    vi.spyOn(adapters.demo, 'run').mockImplementation(
      (context: RunContext) =>
        new Promise((_, reject) =>
          context.signal.addEventListener('abort', () => reject(new Error('Cancelled.'))),
        ),
    );
    const queued = await request('/queue/actions', 'POST', { cardId: card.id, action: 'review' });
    expect(queued.response.status).toBe(202);
    await started;
    const current = board.get<Card>('card', card.id);
    const saved =
      edit === 'delete'
        ? await request(`/cards/${card.id}`, 'DELETE')
        : await request(`/cards/${card.id}`, 'PUT', {
            company: current.company,
            title: current.title,
            location: current.location,
            url: current.url,
            salary: current.salary,
            description: edit === 'source' ? 'An edited fictional posting.' : current.description,
            tags: ['Priority'],
            expectedUpdatedAt: current.updatedAt,
          });
    expect(saved.response.status).toBe(200);
    release();
    if (edit === 'tags') {
      await expect.poll(() => board.get<Card>('card', card.id).state).toBe('in_review');
      expect(board.get<Card>('card', card.id).tags).toEqual(['Priority']);
      return;
    }
    // The startup refuses, so no run claims the job and the user's change stays.
    await expect
      .poll(
        () =>
          board.list<ChatRequest>('chat_request').find((item) => item.boardAction === 'review')
            ?.deliveries[0]?.status,
      )
      .not.toMatch(/^(queued|running)$/);
    expect(board.list<Run>('run').filter((run) => run.status === 'running')).toEqual([]);
    if (edit === 'delete') {
      // The startup stops at its re-read; the job stays deleted rather than being restored.
      expect(() => board.get<Card>('card', card.id)).toThrow('card not found');
      return;
    }
    const stored = board.get<Card>('card', card.id);
    expect(stored.owner ?? null).toBeNull();
    expect(stored.description).toBe('An edited fictional posting.');
    expect(stored.state).toBe('agreed');
    expect(
      board.list<ChatRequest>('chat_request').find((item) => item.boardAction === 'review')
        ?.deliveries[0]?.error,
    ).toContain('This application changed');
  },
);

it('stops a queued rewrite whose packet history lost its stored data and runs another job', async () => {
  const { daemon, request, card } = await draftedCard();
  const { board } = daemon.service;
  const turns = heldChat();
  // The job's history now refers to stored packet data the board does not hold.
  board.db.prepare('INSERT INTO events(json) VALUES (?)').run(
    JSON.stringify({
      id: 0,
      version: 45,
      kind: 'card',
      entityId: card.id,
      data: { ...board.get<Card>('card', card.id), packet: { blob: 'c'.repeat(64) } },
      actor: 'writer',
      message: 'Fixture',
      createdAt: new Date().toISOString(),
    }),
  );
  const thread = daemon.service.createConversation({
    title: 'Application work',
    participants: ['writer'],
    cardId: card.id,
  });
  const rewrite = (
    await daemon.service.externalCall('send_message', {
      conversationId: thread.id,
      content: '@writer This is part 1 of 2 of the full rewrite.\n\nFirst part.',
    })
  ).request as ChatRequest;
  const other = daemon.service.createCard({ company: 'Badger Works', title: 'Engineer' });
  const otherThread = daemon.service.createConversation({
    title: 'Other job',
    participants: ['writer'],
    cardId: other.id,
  });
  await request(`/conversations/${otherThread.id}/messages`, 'POST', {
    content: 'Summarize this job.',
  });
  await expect
    .poll(() => board.get<ChatRequest>('chat_request', rewrite.id).deliveries[0])
    .toMatchObject({ status: 'paused', error: expect.stringContaining('missing the stored data') });
  expect(
    board.list<WorkQueue>('work_queue').find((queue) => queue.cardId === card.id),
  ).toMatchObject({
    paused: true,
    pauseKind: 'failed',
    reason: expect.stringContaining('stored data'),
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  expect(turns[0]!.context.request).toContain('Summarize this job.');
  turns[0]!.complete();
});
