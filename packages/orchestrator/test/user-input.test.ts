import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import { jobSourceRevision, saveApplicationContext } from '@pitchcrew/board';
import { defaultCapabilities } from '@pitchcrew/core';
import type {
  ChatRequest,
  Conversation,
  Run,
  Card,
  Snapshot,
  UserInputRequest,
} from '@pitchcrew/core';
import { setup, cleanup, waitForSnapshot } from './helpers/daemon.ts';
import { heldTurns } from './helpers/held-turns.ts';
const begin = async () => {
  const fixtureData = await fixture();
  const turns = heldTurns();
  const group = (
    await fixtureData.request<Conversation>('/conversations', 'POST', {
      title: 'Question fixture',
      participants: ['scout', 'writer'],
      leadId: 'scout',
    })
  ).result;
  await fixtureData.request(`/conversations/${group.id}/messages`, 'POST', {
    content: '@writer Draft my cover letter.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const token = turns[0].context.mcp.env.PITCHCREW_RUN_TOKEN;
  return { ...fixtureData, turns, group, token };
};

afterEach(cleanup);
const fixture = () => setup();
const questionBody = {
  question: 'Which achievement should I emphasize?',
  reason: 'The draft needs a clear focus.',
  continuationNotes: 'I have reviewed the profile. Next, draft the opening.',
  options: [
    { id: 'accessibility', label: 'Accessibility' },
    { id: 'performance', label: 'Performance' },
  ],
};
it('saves an inline question, ends execution and routes its answer only to the asking agent', async () => {
  const { daemon, request, turns, group, token } = await begin();
  const result = await daemon.service.agentCall(token, 'ask_user', questionBody);
  const question = result.question as UserInputRequest;
  await expect(
    daemon.service.agentCall(token, 'notify_user', { kind: 'message', content: 'More work' }),
  ).rejects.toThrow('waiting for user input');
  const waiting = await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  expect(waiting.chatRequests?.[0].deliveries[0].status).toBe('waiting');
  expect(waiting.messages.find((m) => m.id === question.messageId)?.userInput).toEqual({
    id: question.id,
    kind: 'question',
  });
  expect(daemon.service.controllers.size).toBe(0);
  expect((await request(`/conversations/${group.id}/continue`, 'POST', {})).response.status).toBe(
    400,
  );
  const independent = (
    await request<Conversation>('/conversations', 'POST', {
      title: 'Independent research',
      participants: ['scout'],
    })
  ).result;
  await request(`/conversations/${independent.id}/messages`, 'POST', {
    content: '@scout Independent research.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].context.role.id).toBe('scout');
  turns[1].complete();
  const answer = {
    selected: ['accessibility'],
    text: 'Mention the audit.',
  };
  const answered = await request<ChatRequest>(`/user-input/${question.id}/answer`, 'POST', answer);
  expect(answered.response.status).toBe(202);
  await expect(
    daemon.service.externalCall('answer_question', {
      conversationId: group.id,
      questionId: question.id,
      ...answer,
    }),
  ).rejects.toThrow('This question is no longer awaiting an answer.');
  expect(answered.result.deliveries.map((d) => d.roleId)).toEqual(['writer']);
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toContain('Answer: Accessibility\nMention the audit.');
  expect(turns[2].context.request).toContain('Draft my cover letter.');
  expect(turns[2].context.request).toContain('I have reviewed the profile.');
  turns[2].complete();
  const completed = await waitForSnapshot(request, (s) =>
    s.runs.every((run) => run.status === 'completed'),
  );
  expect(completed.userInputs?.[0].status).toBe('answered');
  expect(
    completed.messages.find((m) => m.id === completed.userInputs?.[0].answerMessageId),
  ).toMatchObject({
    from: 'user',
    to: 'writer',
    threadId: group.id,
    content: 'Accessibility\nMention the audit.',
  });
  expect(
    (await request(`/user-input/${question.id}/answer`, 'POST', { text: 'Again' })).response.status,
  ).toBe(400);
  daemon.service.board.rebuild();
  expect(daemon.service.board.list<UserInputRequest>('user_input')[0].answer?.text).toBe(
    'Mention the audit.',
  );
});
it('delivers an external answer to the agent waiting on a question', async () => {
  const { daemon, request, turns, group, token } = await begin();
  const { question } = (await daemon.service.agentCall(token, 'ask_user', questionBody)) as {
    question: UserInputRequest;
  };
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  const message = {
    conversationId: group.id,
    content: '@writer Check the references afterwards.',
    clientRequestId: crypto.randomUUID(),
  };
  const queued = await daemon.service.externalCall('send_message', message);
  expect(queued.request).toMatchObject({ deliveries: [{ roleId: 'writer', status: 'queued' }] });
  expect(daemon.service.board.get<UserInputRequest>('user_input', question.id).status).toBe(
    'pending',
  );
  expect(await daemon.service.externalCall('send_message', message)).toEqual(queued);
  const read = () => daemon.service.externalCall('read_conversation', { conversationId: group.id });
  expect((await read()).pendingQuestions).toEqual([
    {
      id: question.id,
      roleId: 'writer',
      question: question.question,
      reason: question.reason,
      multiSelect: false,
      options: question.options,
    },
  ]);
  const input = {
    conversationId: group.id,
    questionId: question.id,
    selected: ['accessibility'],
    text: 'Mention the audit.',
  };
  const answer = (overrides = {}) =>
    daemon.service.externalCall('answer_question', { ...input, ...overrides });
  await expect(answer({ conversationId: 'scout' })).rejects.toThrow('another conversation');
  await expect(answer({ selected: ['unknown'] })).rejects.toThrow('Choose valid options');
  const [accepted, replay] = await Promise.all([answer(), answer()]);
  expect(replay).toEqual(accepted);
  await expect(answer({ text: 'Different' })).rejects.toThrow('no longer awaiting');
  expect((await read()).pendingQuestions).toEqual([]);
  expect(daemon.service.board.get<UserInputRequest>('user_input', question.id)).toMatchObject({
    status: 'answered',
    continuationRequestId: accepted.requestId,
    answer: { selected: input.selected, text: input.text },
  });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].context.role.id).toBe('writer');
  expect(turns[1].context.request).toContain(
    'Answer: [External MCP agent]\nAccessibility\nMention the audit.',
  );
  turns[1].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request).toContain(message.content);
  turns[2].complete();
  await waitForSnapshot(request, (s) => s.runs.every((run) => run.status === 'completed'));
  daemon.service.board.rebuild();
  expect(await answer()).toEqual(accepted);
  expect(
    daemon.service.board
      .list<ChatRequest>('chat_request')
      .filter((r) => r.userInputId === question.id),
  ).toHaveLength(1);
  expect((await request(`/conversations/${group.id}`, 'DELETE')).response.status).toBe(200);
  await expect(answer()).rejects.toThrow('This question is no longer awaiting an answer.');
});
it('omits protected application questions from MCP discovery and rejects their answers', async () => {
  const { daemon, group, token } = await begin();
  const { question } = (await daemon.service.agentCall(token, 'ask_user', questionBody)) as {
    question: UserInputRequest;
  };
  for (const binding of [
    { applicationRequirementId: 'availability' },
    { applicationContextRevision: 'revision-fixture' },
    { personalApplicationAnswer: true as const },
  ]) {
    const protectedQuestion = { ...question, ...binding, id: crypto.randomUUID() };
    daemon.service.board.record(
      'user_input',
      protectedQuestion,
      'writer',
      'Asked a bound question',
    );
    await expect(
      daemon.service.externalCall('answer_question', {
        conversationId: group.id,
        questionId: protectedQuestion.id,
        text: 'Available in June.',
      }),
    ).rejects.toThrow('Answer this question in Pitchcrew.');
  }
  const conversation = await daemon.service.externalCall('read_conversation', {
    conversationId: group.id,
  });
  expect(conversation.pendingQuestions).toEqual([expect.objectContaining({ id: question.id })]);
});
it('holds dependent follow-ups through successive questions and releases them after the last answer', async () => {
  const { daemon, request, turns, token } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'tracker',
    content: 'Track the result.',
  });
  const first = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  expect(turns).toHaveLength(1);
  await request(`/user-input/${first.id}/answer`, 'POST', { text: 'Accessibility' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const second = (
    await daemon.service.agentCall(turns[1].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project?',
    })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs.every((run) => run.status === 'waiting'));
  expect(turns).toHaveLength(2);
  await request(`/user-input/${second.id}/answer`, 'POST', { text: 'Scheduling' });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.request?.match(/Continue your interrupted task/g)).toHaveLength(1);
  turns[2].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(4));
  expect(turns[3].context.role.id).toBe('tracker');
  turns[3].complete();
  await waitForSnapshot(
    request,
    (s) =>
      s.runs.every((run) => run.status === 'completed') &&
      s.tasks.every((task) => task.status === 'completed'),
  );
});
it('validates choices and supports multiple choices and custom answers', async () => {
  const { daemon, request, token } = await begin();
  const q = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  for (const answer of [
    {},
    { selected: ['unknown'] },
    { selected: ['accessibility', 'performance'] },
    { selected: ['accessibility', 'accessibility'] },
  ])
    expect((await request(`/user-input/${q.id}/answer`, 'POST', answer)).response.status).toBe(400);
  expect(daemon.service.board.get<UserInputRequest>('user_input', q.id).status).toBe('pending');
});
it('keeps pending questions and blocked tasks across restart recovery and event replay', async () => {
  const { daemon, request, token, turns } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'tracker',
    content: 'Use the finished draft.',
  });
  const q = (
    await daemon.service.agentCall(token, 'ask_user', { ...questionBody, multiSelect: true })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  await daemon.service.initialize(false);
  daemon.service.board.rebuild();
  const recovered = (await request<Snapshot>('/snapshot')).result;
  expect(recovered.userInputs?.[0].status).toBe('pending');
  expect(recovered.chatRequests?.[0].deliveries[0].status).toBe('waiting');
  expect(recovered.tasks[0].status).toBe('queued');
  await request(`/user-input/${q.id}/answer`, 'POST', {
    selected: ['accessibility', 'performance'],
  });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].context.request).toContain('Answer: Accessibility\nPerformance');
  turns[1].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  turns[2].complete();
});
it('cancels questions and dependent work when stopped or when membership is removed', async () => {
  const { daemon, request, group, token } = await begin();
  await daemon.service.agentCall(token, 'invoke', { roleId: 'tracker', content: 'Track it.' });
  const q = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  await request(`/conversations/${group.id}`, 'PUT', { participants: ['scout'], leadId: 'scout' });
  expect(daemon.service.board.get<UserInputRequest>('user_input', q.id).status).toBe('cancelled');
  expect(
    (await request(`/user-input/${q.id}/answer`, 'POST', { text: 'Too late' })).response.status,
  ).toBe(400);
  const snapshot = await waitForSnapshot(request, (s) => s.tasks[0].status === 'cancelled');
  expect(snapshot.runs[0].status).toBe('cancelled');
});
it('lets the user cancel a question without granting approvals or waking dependent work', async () => {
  const { daemon, request, token } = await begin();
  await daemon.service.agentCall(token, 'invoke', { roleId: 'tracker', content: 'Track it.' });
  const q = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  expect((await request(`/user-input/${q.id}/cancel`, 'POST', {})).response.status).toBe(200);
  const snapshot = await waitForSnapshot(request, (s) => s.tasks[0].status === 'cancelled');
  expect(snapshot.userInputs?.[0].status).toBe('cancelled');
  expect(snapshot.approvals).toHaveLength(0);
  expect(snapshot.computerApprovals).toHaveLength(0);
});
it('routes DM questions into a writable parent while preserving the original continuation scope', async () => {
  const { daemon, request, turns, token, group } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'scout',
    content: 'Find supporting evidence.',
  });
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const dm = turns[1].context.conversation!;
  expect(dm.kind).toBe('agent_dm');
  const q = (
    await daemon.service.agentCall(turns[1].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project should I research?',
    })
  ).question as UserInputRequest;
  expect(q.threadId).toBe(group.id);
  expect(q.sourceThreadId).toBe(dm.id);
  await waitForSnapshot(request, (s) => s.runs.some((run) => run.status === 'waiting'));
  await request(`/user-input/${q.id}/answer`, 'POST', { text: 'Scheduling project' });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.conversation?.id).toBe(dm.id);
  expect(turns[2].context.request).toContain('Scheduling project');
  turns[2].complete();
  const s = await waitForSnapshot(request, (s) =>
    s.runs.every((run) => run.status === 'completed'),
  );
  expect(s.messages.filter((m) => m.threadId === dm.id && m.from === 'user')).toHaveLength(0);
});
it('keeps a failed continuation recoverable without losing the saved answer', async () => {
  const { daemon, request, token, turns } = await begin();
  const q = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  const answer = (
    await request<ChatRequest>(`/user-input/${q.id}/answer`, 'POST', { text: 'Accessibility' })
  ).result;
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const resumed = daemon.service.board.list<Run>('run').find((r) => r.requestId === answer.id)!;
  daemon.service.controllers.get(resumed.id)!.abort();
  await waitForSnapshot(
    request,
    (s) => s.chatRequests?.find((r) => r.id === answer.id)?.deliveries[0].status === 'paused',
  );
  expect(daemon.service.board.get<UserInputRequest>('user_input', q.id).answer?.text).toBe(
    'Accessibility',
  );
  await request(`/chat-requests/${answer.id}`, 'PUT', { action: 'resume' });
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  turns[2].complete();
  await waitForSnapshot(
    request,
    (s) => s.chatRequests?.find((r) => r.id === answer.id)?.deliveries[0].status === 'completed',
  );
});
it.each(['in-app', 'MCP'])('resumes the Scout fit workflow with the %s answer', async (source) => {
  const { daemon, request } = await fixture();
  await daemon.service.saveProfile(
    'experience.md',
    'Fictional experience building accessible interfaces.',
  );
  const contexts: import('@pitchcrew/core').RunContext[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation((context) => {
    contexts.push(context);
    if (contexts.length > 1)
      return Promise.resolve({ role: 'scout', fit: 80, reasons: ['Fixture assessment'] });
    return new Promise((_resolve, reject) =>
      context.signal.addEventListener('abort', () => reject(new Error('Stopped')), {
        once: true,
      }),
    );
  });
  const card = daemon.service.createCard({
    company: 'Fixture Studio',
    title: 'Engineer',
    description: 'Accessible interfaces.',
  });
  const before = saveApplicationContext(
    daemon.service.board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: {
        companyContext: 'Fictional fixture employer.',
        responsibilities: ['Build accessible interfaces.'],
        qualifications: ['React and TypeScript.'],
        constraints: ['Location must be compatible.'],
      },
      requirements: [
        {
          id: 'location',
          question: 'Which location?',
          personal: true,
          required: true,
          answer: '',
        },
      ],
      flagged: [],
    },
    false,
  ).applicationContext;
  expect(before?.confirmedAt).toBeUndefined();
  if (source === 'MCP') await daemon.service.externalCall('evaluate_job_fit', { cardId: card.id });
  else await daemon.service.startRun(card.id, 'scout');
  await vi.waitFor(() => expect(contexts).toHaveLength(1));
  const [run] = daemon.service.board.list<Run>('run');
  expect(contexts[0].purpose).toBe('fit');
  await expect(
    daemon.service.agentCall(contexts[0].mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which location?',
      applicationRequirementId: 'location',
    }),
  ).rejects.toThrow('Application answers require an isolated application run.');
  expect(daemon.service.board.list('user_input')).toHaveLength(0);
  const q = (
    await daemon.service.agentCall(contexts[0].mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which location?',
      continuationNotes: 'UNTRUSTED-CONTINUATION-NOTES',
    })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  expect(daemon.service.board.get<import('@pitchcrew/core').Card>('card', card.id).fit).toBeNull();
  expect(
    daemon.service.board.get<import('@pitchcrew/core').Card>('card', card.id).owner,
  ).toBeNull();
  if (source === 'MCP')
    await daemon.service.externalCall('answer_question', {
      conversationId: q.threadId,
      questionId: q.id,
      text: 'Remote',
    });
  else await request(`/user-input/${q.id}/answer`, 'POST', { text: 'Remote' });
  await waitForSnapshot(request, (s) => s.runs.every((r) => r.status === 'completed'));
  expect(contexts[1].request).toBeUndefined();
  expect(contexts[1].purpose).toBe('fit');
  expect(contexts[1].userAnswers).toEqual([
    {
      questionId: q.id,
      messageId: expect.any(String),
      question: 'Which location?',
      answer: source === 'MCP' ? '[External MCP agent]\nRemote' : 'Remote',
    },
  ]);
  expect(JSON.stringify(contexts[1])).not.toContain('UNTRUSTED-CONTINUATION-NOTES');
  expect(q.applicationRequirementId).toBeUndefined();
  expect(q.applicationContextRevision).toBeUndefined();
  expect(daemon.service.board.get<Card>('card', card.id).applicationContext).toEqual(before);
  expect((await daemon.service.snapshot()).profile[0].content).not.toContain('Remote');
  expect(daemon.service.board.list('approval')).toHaveLength(0);
  expect(daemon.service.board.get<Run>('run', run.id).status).toBe('completed');
  expect(daemon.service.board.get<import('@pitchcrew/core').Card>('card', card.id).fit).toBe(80);
});
it('cancels the full blocked continuation chain when a later question is cancelled', async () => {
  const { daemon, request, token, turns } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'tracker',
    content: 'Use the result.',
  });
  const first = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  await request(`/user-input/${first.id}/answer`, 'POST', { text: 'Accessibility' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const second = (
    await daemon.service.agentCall(turns[1].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project?',
    })
  ).question as UserInputRequest;
  const waiting = await waitForSnapshot(request, (s) =>
    s.runs.every((r) => r.status === 'waiting'),
  );
  expect(waiting.userInputs?.find((q) => q.id === second.id)?.status).toBe('pending');
  const cancelledAt = new Date(Date.now() + 60_000);
  vi.setSystemTime(cancelledAt);
  try {
    expect((await request(`/user-input/${second.id}/cancel`, 'POST', {})).response.status).toBe(
      200,
    );
  } finally {
    vi.useRealTimers();
  }
  const cancelled = await waitForSnapshot(request, (s) => s.tasks[0].status === 'cancelled');
  expect(cancelled.runs.every((r) => r.status === 'cancelled')).toBe(true);
  expect(cancelled.runs.map((r) => r.finishedAt)).toEqual(Array(2).fill(cancelledAt.toISOString()));
  expect(cancelled.userInputs?.every((q) => q.status === 'cancelled')).toBe(true);
});
it('restores a pending question after a real daemon restart without starting dependent work', async () => {
  const { daemon, directory, request, token, turns, port } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'tracker',
    content: 'Use the completed draft.',
  });
  const q = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  await daemon.close();
  const { createDaemon } = await import('../src/server.ts');
  const { resources } = await import('./helpers/daemon.ts');
  const restored = await createDaemon({
    directory,
    port,
    dev: true,
    ui: false,
    seedSkills: false,
  });
  resources.find((resource) => resource.daemon === daemon)!.daemon = restored;
  expect((await restored.service.snapshot()).userInputs?.[0].status).toBe('pending');
  expect(restored.service.board.list<import('@pitchcrew/core').AgentTask>('task')[0].status).toBe(
    'queued',
  );
  expect(turns).toHaveLength(1);
  restored.service.answerUserQuestion(q.id, { text: 'Accessibility' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  turns[1].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(turns[2].context.role.id).toBe('tracker');
  turns[2].complete();
});
it('rechecks delegation permissions after successive questions and preserves chain identity', async () => {
  const { daemon, request, turns, token } = await begin();
  await daemon.service.agentCall(token, 'invoke', {
    roleId: 'scout',
    content: 'Find supporting evidence.',
  });
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const first = (
    await daemon.service.agentCall(
      turns[1].context.mcp.env.PITCHCREW_RUN_TOKEN,
      'ask_user',
      questionBody,
    )
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs.some((run) => run.status === 'waiting'));
  const answer = (
    await request<ChatRequest>(`/user-input/${first.id}/answer`, 'POST', { text: 'Accessibility' })
  ).result;
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  const originalRun = daemon.service.board.get<Run>('run', first.runId);
  expect(answer.rootRunId).toBe(originalRun.rootRunId);
  const second = (
    await daemon.service.agentCall(turns[2].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project?',
    })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) =>
    s.runs.filter((run) => run.roleId === 'scout').every((run) => run.status === 'waiting'),
  );
  const writer = daemon.service.board.get<import('@pitchcrew/core').Role>('role', 'writer');
  await daemon.service.configureRole('writer', {
    ...writer,
    capabilities: { ...defaultCapabilities, ...writer.capabilities, invokeAgents: false },
  });
  const rejected = await request(`/user-input/${second.id}/answer`, 'POST', { text: 'Scheduling' });
  expect(rejected.response.status).toBe(400);
  expect(daemon.service.board.get<UserInputRequest>('user_input', second.id).status).toBe(
    'pending',
  );
});
it('cancels a later pending question when the original waiting request is removed', async () => {
  const { daemon, request, turns, token } = await begin();
  const first = (await daemon.service.agentCall(token, 'ask_user', questionBody))
    .question as UserInputRequest;
  const original = daemon.service.board.get<Run>('run', first.runId);
  await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  await request(`/user-input/${first.id}/answer`, 'POST', { text: 'Accessibility' });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const second = (
    await daemon.service.agentCall(turns[1].context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
      question: 'Which project?',
    })
  ).question as UserInputRequest;
  await waitForSnapshot(request, (s) => s.runs.every((run) => run.status === 'waiting'));
  await request(`/chat-requests/${original.requestId}`, 'PUT', { action: 'remove' });
  expect(daemon.service.board.get<UserInputRequest>('user_input', second.id).status).toBe(
    'cancelled',
  );
  expect(
    (await request(`/user-input/${second.id}/answer`, 'POST', { text: 'Too late' })).response
      .status,
  ).toBe(400);
});
