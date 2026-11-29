import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type {
  AgentTask,
  Card,
  ChatContext,
  ChatRequest,
  ChatResult,
  DeepReview,
  Role,
  RunContext,
} from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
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

const draftedCard = async () => {
  const env = await setup();
  await env.request('/profile', 'PUT', { name: 'profile.md', content: 'Built React interfaces.' });
  const card = env.daemon.service.createCard({
    company: 'Antelope Systems',
    title: 'Engineer',
  });
  env.daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(env.request, card.id);
  const writer = env.daemon.service.board.get<Role>('role', 'writer');
  env.daemon.service.board.move(card.id, 'drafting', 'orchestrator');
  await env.daemon.service.applyResult(card.id, writer, { role: 'writer', packet }, [
    { name: 'profile.md', content: 'Built React interfaces.' },
  ]);
  expect(env.daemon.service.board.get<Card>('card', card.id).state).toBe('in_review');
  return { ...env, card };
};

const queueIsOpen = (snapshot: { queue?: { queues: { paused: boolean }[] } | null }) =>
  (snapshot.queue?.queues ?? []).every((queue) => !queue.paused);

afterEach(cleanup);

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
