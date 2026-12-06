import { adapters } from '@pitchcrew/adapters';
import type {
  AgentTask,
  Approval,
  Card,
  ChatRequest,
  ExtractedJob,
  Run,
  UserInputRequest,
} from '@pitchcrew/core';
import { chatPromptFor, promptFor } from '../../adapters/src/process.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { assertConfirmedContext } from '@pitchcrew/board';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  confirmFixtureApplication,
  finish,
  setup,
  waitForSnapshot,
} from './helpers/daemon.ts';
import * as documents from '../src/quality/documents.ts';
import { reviewSummary } from './helpers/review-summary.ts';
import { heldTurns } from './helpers/held-turns.ts';

afterEach(cleanup);

type Daemon = Awaited<ReturnType<typeof setup>>['daemon'];
/** An ordinary chat turn attached to the job, as when the user asks Reviewer in its job chat. */
const chatTurn = (daemon: Daemon, roleId: string, cardId: string) => {
  const id = `chat-${roleId}-${daemon.service.board.events().length}`;
  const run = {
    id,
    cardId,
    roleId,
    runtime: 'demo',
    mode: 'chat',
    status: 'running',
    message: 'Fixture chat turn',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  } satisfies Run;
  daemon.service.board.record('run', run, roleId, 'Fixture');
  daemon.service.controllers.set(id, new AbortController());
  daemon.service.capabilities.set(`token-${id}`, { runId: id, roleId, cardId });
  return {
    token: `token-${id}`,
    end: () => {
      daemon.service.controllers.delete(id);
      daemon.service.board.record(
        'run',
        { ...run, status: 'completed', finishedAt: new Date().toISOString() },
        roleId,
        'Fixture done',
      );
    },
  };
};

it('lets the attached Reviewer record a blocker on the packet while a newer form inspection awaits confirmation', async () => {
  const { daemon, request } = await setup();
  const board = daemon.service.board;
  const card = daemon.service.createCard({
    company: 'Fixture',
    title: 'Engineer',
    url: 'https://example.com/apply',
  });
  board.record('card', { ...card, state: 'changes_requested', packet }, 'writer', 'Fixture draft');
  reviewFixturePacket(board, card.id);
  board.updateCard(
    card.id,
    { formAssessments: [formAssessment(card.id)] },
    'submitter',
    'Inspected form',
  );
  const reviewer = chatTurn(daemon, 'reviewer', card.id);
  const feedback = ['Confirm the newly inspected application questions.'];
  const result = await request(
    '/agent',
    'POST',
    {
      action: 'workflow',
      state: 'changes_requested',
      reason: feedback[0],
      review: { feedback },
    },
    { authorization: `Bearer ${reviewer.token}` },
  );
  expect(result.response.status).toBe(200);
  const saved = board.get<Card>('card', card.id);
  expect(saved.feedback).toEqual(feedback);
  expect(saved.packetReview).toBeUndefined();
  expect(() => assertConfirmedContext(saved)).toThrow();
  reviewer.end();
});

it('saves chat Reviewer blocking feedback for the same-context Writer revision only', async () => {
  const { daemon, request } = await setup();
  const board = daemon.service.board;
  const profile = [{ name: 'profile.md', content: 'Built React interfaces.' }];
  await request('/profile', 'PUT', profile[0]);
  const card = daemon.service.createCard({ company: 'Fictional chat review', title: 'Engineer' });
  const other = daemon.service.createCard({ company: 'Other fixture', title: 'Engineer' });
  daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  board.move(card.id, 'drafting', 'user');
  await daemon.service.applyResult(
    card.id,
    board.get('role', 'writer'),
    { role: 'writer', packet },
    profile,
  );
  await daemon.service.applyResult(
    card.id,
    board.get('role', 'reviewer'),
    { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() },
    profile,
  );
  expect(board.get<Card>('card', card.id).packetReview).toBeDefined();
  const approval = (await request<Approval>(`/cards/${card.id}/approval`, 'POST', {})).result;
  expect(approval.status).toBe('pending');

  const reviewer = chatTurn(daemon, 'reviewer', card.id);
  const scout = chatTurn(daemon, 'scout', card.id);
  const agent = <T>(token: string, body: unknown) =>
    request<T & { error?: string }>('/agent', 'POST', body, { authorization: `Bearer ${token}` });
  const feedback = ['Quote the allowlist exception exactly in the cover letter.'];
  const review = { feedback, suggestions: ['Shorten the opening sentence.'] };
  const before = board.events().length;
  const rejected = [
    [reviewer.token, { state: 'agreed', review }, 'when requesting changes'],
    [reviewer.token, { state: 'changes_requested', review: { feedback: [], suggestions: ['x'] } }],
    [reviewer.token, { state: 'changes_requested', review: { feedback, invented: true } }],
    [reviewer.token, { state: 'changes_requested' }, 'review.feedback'],
    [reviewer.token, { state: 'changes_requested', review, cardId: other.id }, 'attached job'],
    [scout.token, { state: 'changes_requested', review }, 'Reviewer seat'],
  ] as const;
  for (const [token, body, error] of rejected) {
    const result = await agent(token, { action: 'workflow', reason: 'Needs fixes', ...body });
    expect(result.response.status).toBeGreaterThanOrEqual(400);
    if (error) expect(result.result.error).toContain(error);
  }
  expect(board.events()).toHaveLength(before);
  scout.end();

  const saved = await agent<{ card: Card }>(reviewer.token, {
    action: 'workflow',
    state: 'changes_requested',
    reason: 'The cover letter misstates a claim.',
    review,
  });
  expect(saved.response.status).toBe(200);
  const expected = [...feedback, 'Warning: Shorten the opening sentence.'];
  for (const current of [saved.result.card, board.get<Card>('card', card.id)]) {
    expect(current).toMatchObject({ state: 'changes_requested', feedback: expected });
    expect(current.packetReview).toBeUndefined();
  }
  expect(board.get<Approval>('approval', approval.id).status).toBe('rejected');
  board.rebuild();
  expect(board.get<Card>('card', card.id).feedback).toEqual(expected);
  reviewer.end();

  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    reports: [],
    errors: [],
    warnings: [],
    repairable: [],
  });
  const calls: string[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    calls.push(context.purpose!);
    if (context.purpose === 'application-review') {
      expect(context.card.feedback).toEqual([]);
      return { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() };
    }
    expect(context.card.feedback).toEqual(expected);
    expect(promptFor(context)).toContain(feedback[0]);
    return { role: 'writer', packet };
  });
  for (const roleId of ['writer', 'reviewer']) {
    const { result } = await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId });
    await finish(request, result.id);
  }
  expect(calls).toEqual(['application-draft', 'application-review']);
  expect(board.get<Card>('card', card.id).state).toBe('agreed');

  // A brief confirmed after drafting makes the packet stale: no review can be saved against it.
  const source = (
    await request<{ sourceRevision: string; context: { revision: string } }>(
      `/cards/${card.id}/application-context`,
    )
  ).result;
  const changed: ExtractedJob = {
    brief: {
      companyContext: 'Fictional fixture employer, revised.',
      responsibilities: ['Build interfaces.'],
      qualifications: ['React and TypeScript.'],
      constraints: [],
    },
    requirements: [],
    flagged: [],
    form: { status: 'manual' },
  };
  const confirmed = await request(`/cards/${card.id}/application-context/confirm`, 'POST', {
    sourceRevision: source.sourceRevision,
    expectedRevision: source.context.revision,
    context: changed,
  });
  expect(confirmed.response.status).toBe(200);
  const stale = chatTurn(daemon, 'reviewer', card.id);
  const staleBefore = board.get<Card>('card', card.id);
  const result = await agent(stale.token, {
    action: 'workflow',
    state: 'changes_requested',
    reason: 'Stale review',
    review,
  });
  expect(result.result.error).toContain('current confirmed brief');
  expect(board.get<Card>('card', card.id)).toEqual(staleBefore);
  stale.end();
});

it('runs a queued Writer revision while the Documenter’s job-linked profile approval is pending', async () => {
  const { daemon, request } = await setup();
  const { service } = daemon;
  const { board } = service;
  const profile = [{ name: 'profile.md', content: 'Built React interfaces.' }];
  await service.saveProfile(profile[0].name, profile[0].content);
  const card = service.createCard({ company: 'Fixture', title: 'Engineer' });
  service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  board.move(card.id, 'drafting', 'user');
  await service.applyResult(
    card.id,
    board.get('role', 'writer'),
    { role: 'writer', packet },
    profile,
  );
  const thread = service.createConversation({
    title: 'Application',
    participants: ['reviewer'],
    cardId: card.id,
  });
  const turns = heldTurns();
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    reports: [],
    errors: [],
    warnings: [],
    repairable: [],
  });
  vi.spyOn(adapters.demo, 'run').mockResolvedValue({ role: 'writer', packet });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@reviewer Review the packet.',
  });
  await expect.poll(() => turns.length).toBe(1);
  const reviewer = turns[0]!;
  const feedback = ['Lead with the React work.'];
  await service.agentCall(reviewer.token, 'workflow', {
    state: 'changes_requested',
    reason: feedback[0],
    review: { feedback },
  });
  await service.agentCall(reviewer.token, 'message', {
    roleId: 'documenter',
    content: 'Save a note about the React work.',
  });
  const { task: revision } = (await service.agentCall(reviewer.token, 'invoke', {
    roleId: 'writer',
    mode: 'workflow',
    content: 'Revise the packet using the saved feedback.',
  })) as { task: AgentTask };
  reviewer.complete();
  await expect.poll(() => turns.length).toBe(2);
  const documenter = turns[1]!;
  expect(documenter.context.role.id).toBe('documenter');
  const { question } = (await service.agentCall(documenter.token, 'update_profile', {
    input: {
      action: 'save',
      name: 'about-me-fictional.md',
      baseline: null,
      content: 'Built React interfaces.',
      requestConfirmation: true,
    },
  })) as { question: UserInputRequest };
  expect(question).toMatchObject({
    cardId: card.id,
    status: 'pending',
    profileEditConfirmation: { edit: { name: 'about-me-fictional.md' } },
  });
  expect(board.get<AgentTask>('task', revision.id).status).toBe('queued');
  documenter.complete();

  await expect.poll(() => board.get<AgentTask>('task', revision.id).status).toBe('completed');
  expect(board.get<Card>('card', card.id).state).toBe('in_review');
  expect(board.get<UserInputRequest>('user_input', question.id).status).toBe('pending');
  expect(board.get<Run>('run', question.runId).status).toBe('waiting');
  const settled = await waitForSnapshot(request, (snapshot) =>
    snapshot.tasks.some((task) => task.id === revision.id && task.status === 'completed'),
  );
  expect(settled.queue?.queues.find((queue) => queue.cardId === card.id)?.state).toBe('waiting');
});

const verdicts = ['changes requested', 'agreed'] as const;
it.each(verdicts)('settles a held Writer revision after %s', async (verdict) => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const profile = [{ name: 'profile.md', content: 'Built React interfaces.' }];
  await daemon.service.saveProfile(profile[0].name, profile[0].content);
  const card = daemon.service.createCard({ company: 'Fixture', title: 'Engineer' });
  daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  board.move(card.id, 'drafting', 'user');
  await daemon.service.applyResult(
    card.id,
    board.get('role', 'writer'),
    { role: 'writer', packet },
    profile,
  );
  const feedback = ['Lead with the React work.'];
  const thread = daemon.service.createConversation({
    title: 'Application',
    participants: ['writer', 'reviewer'],
    cardId: card.id,
  });
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    const token = context.mcp.env.PITCHCREW_RUN_TOKEN;
    if (context.role.id === 'reviewer') {
      expect(chatPromptFor(context)).toContain('review.feedback');
      // Reproduce a Reviewer who put the blockers in the conversation only.
      return { reply: feedback[0] };
    }
    expect(chatPromptFor(context)).toContain('ask the Reviewer seat to recover');
    await daemon.service.agentCall(token, 'invoke', {
      roleId: 'reviewer',
      mode: 'chat',
      conversationId: thread.id,
      content: 'Recover and save the blockers.',
    });
    await daemon.service.agentCall(token, 'invoke', {
      roleId: 'writer',
      mode: 'workflow',
      content: 'Revise after the blockers are saved.',
    });
    return { reply: 'I queued the revision.' };
  });
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    reports: [],
    errors: [],
    warnings: [],
    repairable: [],
  });
  const run = vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    if (context.purpose === 'application-review')
      return { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() };
    expect(context.purpose).toBe('application-draft');
    expect(context.card.feedback).toEqual(feedback);
    return { role: 'writer', packet };
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@writer Please revise the packet.',
  });
  const held = await waitForSnapshot(request, (snapshot) =>
    snapshot.tasks.some(
      (task) =>
        task.roleId === 'writer' &&
        task.status === 'queued' &&
        /save blocking corrections/.test(task.error),
    ),
  );
  const revision = held.tasks.find((task) => task.roleId === 'writer')!;
  expect(chat.mock.calls.map(([context]) => context.role.id)).toEqual(['writer', 'reviewer']);
  expect(held.queue?.queues.find((queue) => queue.cardId === card.id)).toMatchObject({
    paused: false,
    reason: expect.stringContaining('Run Review packet'),
  });
  expect(run).not.toHaveBeenCalled();

  if (verdict === 'agreed') {
    const draft = daemon.service.queueBoardAction({ cardId: card.id, action: 'draft' });
    const review = daemon.service.queueBoardAction({ cardId: card.id, action: 'review' });
    const afterReview = daemon.service.queueBoardAction({
      cardId: card.id,
      action: 'draft',
      repeat: true,
    });
    await expect.poll(() => board.get<AgentTask>('task', revision.id).status).toBe('cancelled');
    await expect
      .poll(() => board.get<ChatRequest>('chat_request', afterReview.id).deliveries[0])
      .toMatchObject({ status: 'cancelled', error: expect.stringContaining('passed review') });
    expect(board.get<ChatRequest>('chat_request', draft.id).deliveries[0]).toMatchObject({
      status: 'cancelled',
      error: expect.stringContaining('Queue Review packet'),
    });
    expect(board.get<ChatRequest>('chat_request', review.id).deliveries[0].status).toBe(
      'completed',
    );
    expect(board.get<AgentTask>('task', revision.id).error).toContain('passed review');
    expect(board.get<Card>('card', card.id).state).toBe('agreed');
    expect(run).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ purpose: 'application-review' }),
    );
    return;
  }
  const reviewer = chatTurn(daemon, 'reviewer', card.id);
  await daemon.service.agentCall(reviewer.token, 'workflow', {
    state: 'changes_requested',
    reason: feedback[0],
    review: { feedback },
  });
  reviewer.end();
  await expect.poll(() => board.get<AgentTask>('task', revision.id).status).toBe('completed');
  expect(run).toHaveBeenCalledOnce();
  expect(board.get<Card>('card', card.id).state).toBe('in_review');
});
