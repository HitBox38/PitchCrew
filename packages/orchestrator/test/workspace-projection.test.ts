import type {
  AgentTask,
  Approval,
  Card,
  ChatMessage,
  ChatRequest,
  Conversation,
  ConversationHistoryPage,
  FormAssessment,
  Role,
  Run,
  Snapshot,
  UserInputRequest,
  WorkQueue,
} from '@pitchcrew/core';
import { workspaceDeltaHeader } from '@pitchcrew/core/workspace-delta';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { packet } from '../../board/test/fixtures/packet.ts';
import { workspaceQueue } from '../src/crew/queue/projection.ts';
import { snapshotRevision } from '../src/crew/snapshot-revision.ts';
import { registerSnapshot } from '../src/http/snapshot.ts';
import { cleanup, setup } from './helpers/daemon.ts';
import { chatStreams, closeCrewContexts, crewContext } from './helpers/workspace-stream.ts';

afterEach(cleanup);
afterEach(closeCrewContexts);
const deltaHeaders = { [workspaceDeltaHeader]: '1' };

it('keeps the latest form selectors, retry instructions and exact Work pane text without repeating large history', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const card = board.createCard({
    company: 'Fictional',
    title: 'Designer',
    description: '',
    location: '',
    salary: '',
    url: '',
    tags: [],
  });
  const runId = randomUUID();
  const field = {
    selector: '#first-name',
    label: 'First name',
    type: 'text',
    required: true,
    visible: true,
    disabled: false,
    accept: '',
    options: [],
    assessed: true,
    condition: '',
    missingAnswer: '',
  };
  const assessment: FormAssessment = {
    id: randomUUID(),
    cardId: card.id,
    roleId: 'scout',
    runId,
    createdAt: card.createdAt,
    page: {
      url: 'https://fictional.example/apply',
      title: 'Apply',
      digest: 'fixture',
      text: 'Fictional capture '.repeat(4000),
      controls: [field],
    },
    fields: [field],
    blockers: ['Fictional blocker'],
    uninspected: ['Another page'],
  };
  const previous = { ...assessment, id: randomUUID() };
  const savedCard = board.updateCard(
    card.id,
    { formAssessments: [previous, assessment], packet },
    'scout',
    'Inspected a fictional form',
  );
  const task: AgentTask = {
    id: randomUUID(),
    runId,
    rootRunId: runId,
    parentRunId: runId,
    roleId: 'scout',
    cardId: card.id,
    mode: 'chat',
    threadId: 'scout',
    trigger: 'invoke',
    content: 'Fictional follow-up instruction',
    status: 'completed',
    error: '',
    createdAt: card.createdAt,
  };
  const retryable = {
    ...task,
    id: randomUUID(),
    status: 'failed',
    error: 'Fictional failure',
  } as const;
  const delegate: AgentTask = {
    ...task,
    id: randomUUID(),
    roundId: randomUUID(),
    roundPart: 'delegate',
    content: 'Fictional delegation card instruction',
  };
  board.record('task', task, 'scout', 'Saved a follow-up');
  board.record('task', retryable, 'scout', 'Recorded a failed follow-up');
  board.record('task', delegate, 'scout', 'Completed a delegation subtask');
  const question: UserInputRequest = {
    id: randomUUID(),
    runId,
    cardId: card.id,
    roleId: 'scout',
    threadId: 'scout',
    sourceThreadId: 'scout',
    messageId: randomUUID(),
    createdAt: card.createdAt,
    status: 'pending',
    question: 'What should we do?',
    reason: 'Fictional reason',
    options: [],
    multiSelect: false,
    continuationNotes: 'Resume the fictional review verbatim.',
  };
  board.record('user_input', question, 'scout', 'Asked for input');

  const full = (await request<Snapshot>('/snapshot')).result;
  const legacy = (await request<Snapshot>('/snapshot?view=workspace')).result;
  const workspace = (
    await request<Snapshot>('/snapshot?view=workspace', 'GET', undefined, deltaHeaders)
  ).result;
  expect(full.cards).toContainEqual(savedCard);
  expect(full.tasks).toEqual([task, retryable, delegate]);
  expect(full.userInputs).toEqual([question]);
  expect(legacy.cards.find(({ id }) => id === card.id)?.formAssessments).toEqual([
    previous,
    assessment,
  ]);
  expect(legacy.tasks).toEqual(full.tasks);
  expect(legacy.userInputs).toEqual(full.userInputs);
  const { controls: _controls, ...page } = assessment.page;
  expect(workspace.cards.find(({ id }) => id === card.id)?.formAssessments).toEqual([
    { ...assessment, page: { ...page, text: '' } },
  ]);
  expect(workspace.tasks).toEqual([
    { ...task, content: '', contentDeferred: true },
    retryable,
    delegate,
  ]);
  expect(workspace.userInputs).toEqual([{ ...question, continuationNotes: '' }]);
  expect(workspace.events.find((event) => event.kind === 'card')?.data).not.toHaveProperty(
    'formAssessments',
  );
  expect(workspace.events.find((event) => event.kind === 'task')?.data).toMatchObject({
    content: '',
  });
  expect((await request(`/cards/${card.id}`)).result).toEqual(savedCard);
  const missing = randomUUID();
  const contentsPath = `/tasks/content?ids=${task.id},${missing},${retryable.id}`;
  const contents = await request(contentsPath);
  expect(contents.response.status).toBe(200);
  expect(contents.result).toEqual({
    [task.id]: task.content,
    [retryable.id]: retryable.content,
  });
  expect((await request(`/tasks/content?ids=${missing}`)).result).toEqual({});
  const anonymous = await fetch(`${daemon.url}/api${contentsPath}`);
  expect(anonymous.status).toBe(403);
  await anonymous.body?.cancel();
});

it('compacts recent card and run events while preserving milestones, effective settings and stored history', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const created = board.createCard({
    company: 'Fictional',
    title: 'Designer',
    description: 'Full job description',
    sourceHtml: '<p>Captured posting</p>',
    location: '',
    url: '',
    salary: '',
    tags: [],
  });
  const card = board.updateCard(created.id, { packet }, 'writer', 'Drafted résumé');
  const cardEvent = board.history(card.id)[0];
  const run: Run = {
    id: randomUUID(),
    cardId: card.id,
    threadId: 'scout',
    roleId: 'scout',
    runtime: 'demo',
    status: 'completed',
    message: 'Finished the fictional review',
    inputPacketDigest: 'fictional-input-digest',
    profileDigest: 'fictional-profile-digest',
    startedAt: card.createdAt,
    finishedAt: card.createdAt,
    configuration: {
      role: { ...board.get<Role>('role', 'scout'), model: 'fixture-model', reasoning: 'high' },
      revision: 'r1',
      skillsRevision: 's1',
      skills: [],
    },
    activity: [
      {
        id: 'step',
        kind: 'commentary',
        label: 'Fictional step',
        status: 'completed',
        startedAt: card.createdAt,
        finishedAt: card.createdAt,
      },
    ],
  };
  const runEvent = board.record('run', run, 'scout', 'Fictional review');
  const {
    configuration: _configuration,
    activity: _activity,
    inputPacketDigest: _input,
    profileDigest: _profile,
    ...smallRun
  } = run;
  const legacy: Run = { ...smallRun, id: randomUUID() };
  const legacyEvent = board.record('run', legacy, 'scout', 'Legacy turn');
  const full = (await request<Snapshot>('/snapshot')).result;
  const compact = (
    await request<Snapshot>('/snapshot?view=workspace', 'GET', undefined, deltaHeaders)
  ).result;
  expect(full.events.slice(0, 3)).toEqual([legacyEvent, runEvent, cardEvent]);
  const { sourceHtml: _sourceHtml, ...smallCard } = card;
  expect(compact.events.slice(0, 3)).toEqual([
    legacyEvent,
    { ...runEvent, data: { ...smallRun, model: 'fixture-model', reasoning: 'high' } },
    {
      ...cardEvent,
      data: {
        ...smallCard,
        description: '',
        packet: { resume: packet.resume, coverLetter: '', formAnswers: '', note: '', claims: [] },
      },
    },
  ]);
  expect(full.runs).toContainEqual(run);
  expect(compact.runs).toContainEqual({ ...smallRun, model: 'fixture-model', reasoning: 'high' });
  expect(board.history(run.id)).toEqual([runEvent]);
  // Job details reads the posting text; the captured markup is not sent to the UI.
  const opened = (await request<Card>(`/cards/${card.id}`)).result;
  expect(opened).toEqual(smallCard);
  expect(opened.sourceHtml).toBeUndefined();
});

it('keeps the full API compatible while the UI loads bounded previews, history pages and full job details', async () => {
  const { daemon, request, cookie } = await setup();
  const card = daemon.service.board.createCard({
    company: 'Fictional',
    title: 'Engineer',
    description: 'Private job source '.repeat(1000),
    sourceHtml: '<article>Captured job</article>',
    location: 'Remote',
    url: '',
    salary: '',
    tags: [],
  });
  const messages: ChatMessage[] = [];
  for (let i = 0; i < 125; i++) {
    const message: ChatMessage = {
      id: randomUUID(),
      threadId: 'scout',
      from: i % 2 ? 'scout' : 'user',
      to: 'scout',
      content: `Fictional ${i} ` + 'x'.repeat(3000),
      createdAt: new Date(1792180000000 + i).toISOString(),
      cardId: null,
      runId: null,
    };
    daemon.service.board.record('message', message, message.from, 'Fictional history');
    messages.push(message);
  }
  const requestFor = (id: string, status: 'completed' | 'paused'): ChatRequest => ({
    id,
    threadId: 'scout',
    messageId: `${id}-message`,
    content: `Fictional request ${id} ` + 'y'.repeat(2000),
    attachments: [
      {
        id: `${id}-file`,
        name: 'fictional.txt',
        mimeType: 'text/plain',
        size: 12,
        sha256: 'a'.repeat(64),
      },
    ],
    references: [{ kind: 'agent', id: 'scout', label: 'Scout', token: '@scout', start: 0, end: 6 }],
    createdAt: '2026-11-10T10:00:00.000Z',
    order: status === 'paused' ? 2 : 1,
    deliveries: [{ roleId: 'scout', status, runId: null, error: '' }],
  });
  const settled = requestFor('settled', 'completed');
  const held = requestFor('held', 'paused');
  daemon.service.board.record('chat_request', settled, 'user', 'Fictional request');
  daemon.service.board.record('chat_request', held, 'user', 'Fictional request');
  const full = await request<Snapshot>('/snapshot');
  const compact = await request<Snapshot>('/snapshot?view=workspace');
  expect(full.result.messages).toHaveLength(125);
  expect(full.result.cards.find((item) => item.id === card.id)?.description).toBe(card.description);
  expect(compact.result.workspace).toBe(true);
  const requestsOf = (snapshot: Snapshot) =>
    new Map((snapshot.chatRequests ?? []).map((item) => [item.id, item]));
  expect(requestsOf(full.result).get('settled')).toEqual(settled);
  expect(requestsOf(full.result).get('held')).toEqual(held);
  expect(requestsOf(full.result).get('settled')).not.toHaveProperty('compact');
  const slim = requestsOf(compact.result).get('settled');
  expect(slim).toMatchObject({
    id: settled.id,
    messageId: settled.messageId,
    order: settled.order,
    deliveries: settled.deliveries,
    content: '',
    attachments: [],
    compact: true,
  });
  expect(slim?.references).toBeUndefined();
  expect(requestsOf(compact.result).get('held')).toEqual(held);
  expect(compact.result.messages).toHaveLength(1);
  expect(compact.result.messageHistory?.threads.scout.count).toBe(125);
  expect(compact.result.cards.find((item) => item.id === card.id)).toMatchObject({
    description: '',
  });
  expect(compact.result.cards.find((item) => item.id === card.id)?.sourceHtml).toBeUndefined();
  expect(JSON.stringify(compact.result).length).toBeLessThan(JSON.stringify(full.result).length);
  const { sourceHtml: _markup, ...posting } = card;
  const opened = (await request<Card>(`/cards/${card.id}`)).result;
  expect(opened).toEqual(posting);
  expect(opened.sourceHtml).toBeUndefined();
  const latest = (await request<ConversationHistoryPage>('/conversations/scout/history')).result;
  expect(latest.items.map((item) => item.id)).toEqual(
    messages.slice(-50).map((message) => message.id),
  );
  expect(
    (
      await request<ConversationHistoryPage>(`/conversations/scout/history?anchor=${latest.older}`)
    ).result.items.map((item) => item.id),
  ).toEqual(messages.slice(25, 75).map((message) => message.id));
  expect(
    (await request<{ threads: string[] }>('/conversations/search?q=Fictional%200%20')).result
      .threads,
  ).toContain('scout');
  const headers = { host: new URL(daemon.url).host, cookie, 'x-pitchcrew-client': 'ui' };
  const a = await daemon.app.inject({ url: '/api/snapshot?view=workspace', headers });
  const b = await daemon.app.inject({
    url: '/api/snapshot?view=workspace',
    headers: { ...headers, 'if-none-match': String(a.headers.etag) },
  });
  expect(b.statusCode).toBe(304);
  const c = await daemon.app.inject({
    url: '/api/snapshot',
    headers: { ...headers, 'if-none-match': String(a.headers.etag) },
  });
  expect(c.statusCode).toBe(200);
  expect(c.json().messages).toHaveLength(125);
});
it('does not send saved history through the compact event stream or weaken local session checks', async () => {
  const { daemon, cookie } = await setup();
  for (let i = 0; i < 80; i++)
    daemon.service.board.record(
      'message',
      {
        id: randomUUID(),
        threadId: 'scout',
        from: 'user',
        to: 'scout',
        content: 'Fictional private history '.repeat(100),
        cardId: null,
        runId: null,
        createdAt: new Date().toISOString(),
      },
      'user',
      'Fixture',
    );
  const controller = new AbortController();
  try {
    const response = await fetch(`${daemon.url}/api/chat/stream?view=workspace`, {
      headers: { cookie, 'x-pitchcrew-client': 'ui' },
      signal: controller.signal,
    });
    const reader = response.body!.getReader();
    const frame = new TextDecoder().decode((await reader.read()).value);
    const update = JSON.parse(frame.slice(6));
    expect(update.messages).toHaveLength(1);
    expect(update.messages[0].content.length).toBeLessThanOrEqual(240);
    expect(update.messageHistory.threads.scout.count).toBe(80);
    await reader.cancel();
  } finally {
    controller.abort();
  }
  for (const path of [
    '/snapshot?view=workspace',
    '/conversations/scout/history',
    '/conversations/search?q=private',
  ])
    expect((await fetch(`${daemon.url}/api${path}`)).status).toBe(403);
});

const job = (board: Awaited<ReturnType<typeof crewContext>>['board']) =>
  board.createCard({
    company: 'Fictional',
    title: 'Designer',
    description: 'A long fictional job description.',
    location: '',
    salary: '',
    url: '',
    tags: [],
  });
const runRecord = (id: string, patch: Partial<Run> = {}): Run => ({
  id,
  cardId: null,
  roleId: 'scout',
  runtime: 'demo',
  status: 'running',
  message: '',
  startedAt: new Date().toISOString(),
  finishedAt: null,
  mode: 'chat',
  threadId: 'scout',
  ...patch,
});

it('titles and excludes queue lanes as before while reading only job titles', async () => {
  const context = await crewContext('pitchcrew-queue-titles-');
  const { board } = context;
  const card = job(board);
  const now = new Date().toISOString();
  board.record(
    'conversation',
    {
      id: 'fictional-thread',
      title: 'Fictional thread',
      kind: 'group',
      participants: ['scout'],
      leadId: null,
      cardId: null,
      createdBy: 'user',
      createdAt: now,
      updatedAt: now,
      archived: false,
      pinned: false,
      configurations: {},
    } satisfies Conversation,
    'user',
    'Fixture',
  );
  const lanes = [
    { id: `job:${card.id}`, cardId: card.id, threadId: 'scout' },
    { id: 'job:missing-job', cardId: 'missing-job', threadId: 'scout' },
    { id: 'conversation:fictional-thread', cardId: null, threadId: 'fictional-thread' },
    { id: 'conversation:missing-thread', cardId: null, threadId: 'missing-thread' },
    { id: 'routine:fictional', cardId: null, threadId: 'scout' },
  ];
  lanes.forEach((lane, order) =>
    board.record(
      'work_queue',
      { ...lane, order, paused: false, reason: '', updatedAt: now } satisfies WorkQueue,
      'system',
      'Fixture',
    ),
  );
  for (const [id, patch] of [
    ['job-run', { cardId: card.id }],
    ['missing-job-run', { cardId: 'missing-job' }],
    ['conversation-run', { threadId: 'fictional-thread' }],
    ['missing-thread-run', { threadId: 'missing-thread' }],
    ['routine-run', { routineId: 'fictional' }],
  ] as const)
    board.record('run', runRecord(id, patch), 'system', 'Fixture');
  const list = vi.spyOn(board, 'list');
  const view = workspaceQueue(context).queues.map(({ id, title, state, runs }) => ({
    id,
    title,
    state,
    runs: runs.map((run) => run.id),
  }));
  expect(view).toEqual([
    { id: `job:${card.id}`, title: 'Fictional: Designer', state: 'running', runs: ['job-run'] },
    {
      id: 'conversation:fictional-thread',
      title: 'Fictional thread',
      state: 'running',
      runs: ['conversation-run'],
    },
  ]);
  expect(list.mock.calls.map(([kind]) => kind)).not.toContain('card');
});

const deepFreeze = (value: unknown) => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
};

it('freezes shared sections when they are built, so a caller cannot change later reads', async () => {
  const context = await crewContext('pitchcrew-sealed-sections-');
  const { board } = context;
  job(board);
  board.record('run', runRecord('live-run'), 'scout', 'Fixture');
  board.record(
    'message',
    {
      id: randomUUID(),
      threadId: 'scout',
      from: 'scout',
      to: 'user',
      content: 'Fictional reply',
      cardId: null,
      runId: null,
      createdAt: new Date().toISOString(),
    } satisfies ChatMessage,
    'scout',
    'Fixture',
  );
  const { open } = chatStreams(context);
  const stream = open();
  for (const deferWorkspaceDetails of [false, true]) {
    const built = await context.snapshot({ workspace: true, deferWorkspaceDetails });
    const shared = (snapshot: typeof built) =>
      JSON.stringify([
        snapshot.cards,
        snapshot.runs,
        snapshot.messages,
        snapshot.messageHistory!.threads,
        snapshot.chatRequests,
        snapshot.approvals,
      ]);
    const before = shared(built);
    expect(() => built.cards[0]!.tags.push('Fictional tag')).toThrow(TypeError);
    expect(() => built.runs.push(runRecord('Fictional run'))).toThrow(TypeError);
    expect(() => {
      built.messages[0]!.content = 'Fictional edit';
    }).toThrow(TypeError);
    expect(() =>
      Object.assign(built.messageHistory!.threads, { fictional: { count: 1, incomingAt: '' } }),
    ).toThrow(TypeError);
    expect(shared(await context.snapshot({ workspace: true, deferWorkspaceDetails }))).toBe(before);
  }
  expect(JSON.stringify(stream.frames)).not.toContain('Fictional edit');
  stream.emit('close');
});

it('never changes shared workspace sections on the snapshot and stream paths', async () => {
  const context = await crewContext('pitchcrew-frozen-sections-');
  const { board } = context;
  const now = new Date().toISOString();
  const card = job(board);
  board.record('run', runRecord('live-run'), 'scout', 'Fixture');
  board.record(
    'message',
    {
      id: randomUUID(),
      threadId: 'scout',
      from: 'scout',
      to: 'user',
      content: 'Fictional reply',
      cardId: null,
      runId: null,
      createdAt: now,
    } satisfies ChatMessage,
    'scout',
    'Fixture',
  );
  board.record(
    'user_input',
    {
      id: randomUUID(),
      threadId: 'scout',
      sourceThreadId: 'scout',
      roleId: 'scout',
      runId: 'live-run',
      messageId: randomUUID(),
      cardId: null,
      question: 'Fictional question',
      reason: '',
      continuationNotes: 'Fictional private notes',
      options: [],
      multiSelect: false,
      createdAt: now,
      status: 'pending',
    } satisfies UserInputRequest,
    'scout',
    'Fixture',
  );
  board.record(
    'chat_request',
    {
      id: randomUUID(),
      threadId: 'scout',
      messageId: randomUUID(),
      content: 'Fictional request',
      attachments: [],
      createdAt: now,
      order: 1,
      deliveries: [{ roleId: 'scout', status: 'queued', runId: null, error: '' }],
    } satisfies ChatRequest,
    'user',
    'Fixture',
  );
  board.record(
    'task',
    {
      id: randomUUID(),
      parentRunId: 'live-run',
      rootRunId: 'live-run',
      roleId: 'scout',
      cardId: null,
      mode: 'chat',
      trigger: 'message',
      threadId: 'scout',
      content: 'Fictional follow-up',
      status: 'queued',
      runId: null,
      error: '',
      createdAt: now,
    } satisfies AgentTask,
    'scout',
    'Fixture',
  );
  board.record(
    'approval',
    { id: randomUUID(), cardId: card.id, status: 'pending', createdAt: now } as Approval,
    'user',
    'Fixture',
  );
  const app = Fastify();
  registerSnapshot(app, {
    snapshot: (options) => context.snapshot(options),
    snapshotRevision: (options) => snapshotRevision(context, options),
  });
  const get = (headers: Record<string, string> = {}, query = '') =>
    app.inject({ url: `/api/snapshot?view=workspace${query}`, headers });
  try {
    const base = await get({ [workspaceDeltaHeader]: '1' });
    const shared = async () => {
      const sections = [];
      for (const deferWorkspaceDetails of [false, true]) {
        const snapshot = await context.snapshot({ workspace: true, deferWorkspaceDetails });
        // Without deferred details, questions and tasks are full board lists, never shared.
        if (deferWorkspaceDetails) sections.push(snapshot.userInputs, snapshot.tasks);
        sections.push(
          snapshot.cards,
          snapshot.chatRequests,
          snapshot.messages,
          snapshot.notificationMessages,
          snapshot.messageHistory!.threads,
          snapshot.runs,
          snapshot.approvals,
          snapshot.computerApprovals,
        );
      }
      return sections;
    };
    for (const section of await shared()) deepFreeze(section);
    // Reads without a write serve the frozen values themselves.
    expect((await shared()).every((section) => Object.isFrozen(section))).toBe(true);

    expect((await get()).statusCode).toBe(200);
    expect((await get({}, '&live=1')).statusCode).toBe(200);
    const added = job(board);
    const delta = await get({
      [workspaceDeltaHeader]: '1',
      'if-none-match': String(base.headers.etag),
    });
    expect(delta.statusCode).toBe(200);
    expect(delta.body).toContain(added.id);

    const { open, publish } = chatStreams(context);
    const stream = open();
    // A write outside the message sections leaves the stream on the frozen values.
    board.record(
      'approval',
      { id: randomUUID(), cardId: card.id, status: 'pending', createdAt: now } as Approval,
      'user',
      'Fixture',
    );
    publish(true);
    expect(stream.frames).toHaveLength(2);
    expect(stream.frames[0]).toHaveProperty('userInputs');
    stream.emit('close');
  } finally {
    await app.close();
  }
});
