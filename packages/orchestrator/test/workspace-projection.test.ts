import type {
  AgentTask,
  Approval,
  ChatMessage,
  ChatRequest,
  ComputerApproval,
  ConversationHistoryPage,
  FormAssessment,
  Role,
  Run,
  Snapshot,
  UserInputRequest,
} from '@pitchcrew/core';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { packet } from '../../board/test/fixtures/packet.ts';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(cleanup);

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
  board.record('task', task, 'scout', 'Saved a follow-up');
  board.record('task', retryable, 'scout', 'Recorded a failed follow-up');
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
  const workspace = (await request<Snapshot>('/snapshot?view=workspace')).result;
  expect(full.cards).toContainEqual(savedCard);
  expect(full.tasks).toEqual([task, retryable]);
  expect(full.userInputs).toEqual([question]);
  const { controls: _controls, ...page } = assessment.page;
  expect(workspace.cards.find(({ id }) => id === card.id)?.formAssessments).toEqual([
    { ...assessment, page: { ...page, text: '' } },
  ]);
  expect(workspace.tasks).toEqual([{ ...task, content: '', contentDeferred: true }, retryable]);
  expect(workspace.userInputs).toEqual([{ ...question, continuationNotes: '' }]);
  expect(workspace.events.find((event) => event.kind === 'card')?.data).not.toHaveProperty(
    'formAssessments',
  );
  expect(workspace.events.find((event) => event.kind === 'task')?.data).toMatchObject({
    content: '',
  });
  expect((await request(`/cards/${card.id}`)).result).toEqual(savedCard);
  const contentsPath = `/tasks/content?ids=${task.id},${retryable.id}`;
  expect((await request(contentsPath)).result).toEqual({
    [task.id]: task.content,
    [retryable.id]: retryable.content,
  });
  const anonymous = await fetch(`${daemon.url}/api${contentsPath}`);
  expect(anonymous.status).toBe(403);
  await anonymous.body?.cancel();
});

it('defers historic browser evidence and frozen artifact bytes while keeping exact file reads user-only', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const createdAt = '2026-11-10T10:00:00.000Z';
  const screenshot = Buffer.alloc(32_768, 31).toString('base64');
  const text = 'Fictional captured résumé';
  const pending: ComputerApproval = {
    id: randomUUID(),
    runId: randomUUID(),
    roleId: 'scout',
    cardId: null,
    action: { kind: 'navigate', url: 'https://fictional.example/jobs' },
    page: { url: 'about:blank', title: 'Fictional page', text, screenshot, digest: 'page-digest' },
    reason: 'Review the fictional opening',
    digest: 'approval-digest',
    status: 'pending',
    error: '',
    createdAt,
    decidedAt: null,
  };
  const historical: ComputerApproval = {
    ...pending,
    id: randomUUID(),
    status: 'rejected',
    decidedAt: createdAt,
  };
  board.record('computer_approval', pending, 'scout', 'Fictional pending approval');
  board.record('computer_approval', historical, 'user', 'Fictional past decision');
  const bytes = Buffer.alloc(32_768, 42);
  const artifact = {
    name: 'resume.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    source: 'resume',
    digest: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.toString('base64'),
  } as const;
  const approval: Approval = {
    id: randomUUID(),
    cardId: randomUUID(),
    action: 'export_packet',
    packet,
    artifacts: [artifact],
    createdAt,
    decidedAt: null,
    status: 'pending',
    digest: 'packet-digest',
  };
  board.record('approval', approval, 'writer', 'Fictional frozen file');

  const full = (await request<Snapshot>('/snapshot')).result;
  const workspace = (await request<Snapshot>('/snapshot?view=workspace')).result;
  expect(full.computerApprovals).toEqual([historical, pending]);
  expect(full.approvals).toEqual([approval]);
  const summary = {
    ...historical,
    page: { ...historical.page, screenshot: '', text: '' },
    evidence: { screenshotBytes: 32_768, textBytes: Buffer.byteLength(text) },
  };
  const packetSummary = {
    ...approval,
    artifacts: [{ ...artifact, bytes: '', byteSize: bytes.length }],
  };
  expect(workspace.computerApprovals).toEqual([summary, pending]);
  expect(workspace.approvals).toEqual([packetSummary]);
  expect(workspace.events.slice(0, 3).map(({ data }) => data)).toEqual([
    packetSummary,
    summary,
    { ...summary, id: pending.id, status: 'pending', decidedAt: null },
  ]);
  expect(JSON.stringify(workspace).length).toBeLessThan(JSON.stringify(full).length - 150_000);

  const evidencePath = `/computer-approvals/${historical.id}/evidence`;
  const artifactPath = `/approvals/${approval.id}/artifacts/${artifact.digest}`;
  expect((await request(`${evidencePath}/screenshot`)).result).toEqual({ bytes: screenshot });
  expect((await request(`${evidencePath}/text`)).result).toEqual({ text });
  expect((await request(artifactPath)).result).toEqual({ bytes: artifact.bytes });
  const missing = await request(`/approvals/${approval.id}/artifacts/${'a'.repeat(64)}`);
  expect(missing.response.status).toBe(404);
  for (const path of [`${evidencePath}/screenshot`, artifactPath]) {
    const response = await fetch(`${daemon.url}/api${path}`);
    expect(response.status).toBe(403);
    await response.body?.cancel();
  }
  expect(board.get('computer_approval', historical.id)).toEqual(historical);
  expect(board.get('approval', approval.id)).toEqual(approval);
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
  const compact = (await request<Snapshot>('/snapshot?view=workspace')).result;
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
  expect((await request(`/cards/${card.id}`)).result).toEqual(card);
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
  expect((await request(`/cards/${card.id}`)).result).toEqual(card);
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
