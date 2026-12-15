import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { saveApplicationContext } from '@pitchcrew/board';
import { digestBytes } from '@pitchcrew/packet';
import {
  cardInput,
  defaultCapabilities,
  type Card,
  type ChatMessage,
  type ChatRequest,
  type Conversation,
  type DeepReview,
  type ExtractedJob,
  type ReviewAssessment,
  type ReviewSubagent,
  type Role,
  type Run,
} from '@pitchcrew/core';
import { reviewPerspectives, type ReviewPerspective } from '@pitchcrew/core/deep-review-labels';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '../../adapters/src/index.ts';
import { cleanup, finish, setup, waitForSnapshot } from '../../orchestrator/test/helpers/daemon.ts';
import { deepReviewFixture } from '../../orchestrator/test/helpers/deep-reviews.ts';
import { postingLinks, recordedPostings } from '../../orchestrator/test/helpers/job-links.ts';
import { rewind } from '../../orchestrator/test/helpers/rewind.ts';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import {
  disableExternalAccess,
  enableExternalAccess,
  readExternalAccess,
} from '../src/external/access.ts';

const execute = promisify(execFile);
const clients: Client[] = [];
afterEach(async () => {
  try {
    await Promise.all(clients.splice(0).map((client) => client.close()));
    await cleanup();
  } finally {
    vi.restoreAllMocks();
  }
});
const cli = fileURLToPath(new URL('../../orchestrator/src/cli.ts', import.meta.url));
const command = async (directory: string, ...args: string[]) =>
  execute(
    process.execPath,
    ['--import', import.meta.resolve('tsx'), cli, 'mcp', ...args, '--home', directory],
    { cwd: directory },
  );
const connect = async (directory: string, port: number) => {
  const { stdout } = await command(directory, 'config', '--port', String(port));
  const config = JSON.parse(stdout).mcpServers.pitchcrew as { command: string; args: string[] };
  const client = new Client({ name: 'external-agent-fixture', version: '1.0.0' });
  clients.push(client);
  await client.connect(new StdioClientTransport({ ...config, cwd: directory, stderr: 'pipe' }));
  return client;
};

it('connects from another working directory, advertises read-only tools and revokes live connections', async () => {
  const { daemon, directory } = await setup();
  expect(JSON.parse((await command(directory, 'status')).stdout)).toEqual({
    enabled: false,
    write: false,
  });
  await expect(command(directory, 'serve')).rejects.toThrow('disabled');
  await command(directory, 'enable');
  const access = (await readExternalAccess(directory))!;
  if (process.platform !== 'win32')
    expect((await stat(join(directory, 'external-mcp.json'))).mode & 0o777).toBe(0o600);
  const config = await command(directory, 'config');
  expect(config.stdout).not.toContain(access.token);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const tools = (await client.listTools()).tools;
  expect(tools).toHaveLength(10);
  expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
  const result = await client.callTool({ name: 'pitchcrew_status', arguments: {} });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    jobs: 0,
    agents: expect.arrayContaining([expect.objectContaining({ id: 'scout' })]),
  });
  expect(
    (
      await client.callTool({
        name: 'pitchcrew_create_job',
        arguments: { company: 'Acme', title: 'Engineer' },
      })
    ).isError,
  ).toBe(true);
  for (const [action, input] of [
    ['create_job', { company: 'Acme', title: 'Engineer' }],
    ['sync_profile_from_repo', {}],
    ['prepare_application_brief', {}],
    ['confirm_application_brief', {}],
    ['evaluate_job_fit', {}],
    ['answer_question', {}],
    ['start_deep_review', {}],
  ]) {
    const forbiddenWrite = await fetch(`${daemon.url}/api/external-mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${access.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, input }),
    });
    expect(forbiddenWrite.status).toBe(403);
  }
  await command(directory, 'disable');
  expect((await client.callTool({ name: 'pitchcrew_status', arguments: {} })).isError).toBe(true);
  expect(daemon.service.board.list('card')).toHaveLength(0);
}, 30000);

it('reads the same deep review report and before/after resume as the UI over read-only stdio', async () => {
  const { daemon, directory, port, request, card } = await deepReviewFixture();
  const specialistVerdicts = new Map<
    ReviewPerspective,
    ReviewAssessment['perspectives'][number]['verdict']
  >([
    ['relevance', 'MAYBE'],
    ['readability', 'HIRE'],
    ['impact', 'PASS'],
    ['collaboration', 'MAYBE'],
  ]);
  const rationale = `${'The verified experience supports this assessment. '.repeat(35)}The complete rationale ends here.`;
  const demoRun = adapters.demo.run;
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    const result = await demoRun(context);
    if (result.role === 'reviewer' && result.assessment)
      for (const perspective of result.assessment.perspectives) {
        perspective.rationale = rationale;
        perspective.verdict =
          specialistVerdicts.get(perspective.perspective) ?? perspective.verdict;
      }
    if (
      result.role === 'reviewer' &&
      result.assessment &&
      context.deepReview?.stage === 'review' &&
      !context.deepReview.subagent
    ) {
      result.assessment.findings.push({
        severity: 'advisory',
        quote: 'Built a React interface.',
        reason: 'Make the experience heading more specific.',
        correction: 'Rename the section Relevant Experience.',
        perspectives: ['recruiter'],
      });
    }
    if (result.role === 'writer' && context.deepReview?.stage === 'correction')
      result.packet.resume = result.packet.resume.replace(
        '## Application for',
        '## Relevant Experience for',
      );
    return result;
  });
  const { result: run } = await request<Run>(`/cards/${card.id}/deep-reviews`, 'POST', {
    requestedPerspectives: Object.keys(reviewPerspectives),
  });
  await finish(request, run.id);
  const { result: detail } = await request<{
    report: DeepReview;
    subagents: ReviewSubagent[];
    nextOffset: number | null;
  }>(`/cards/${card.id}/deep-reviews/${run.deepReviewId}`);
  expect(detail.report.before?.perspectives).toHaveLength(7);
  expect(detail.report.after?.perspectives).toHaveLength(7);
  expect(detail.report.originalResume).toContain('## Application for');
  expect(detail.report.finalResume).toContain('## Relevant Experience for');
  expect(detail.subagents).toHaveLength(11);
  const verdicts = [...specialistVerdicts].map(([perspective, verdict]) =>
    expect.objectContaining({ perspective, verdict, stage: 'review' }),
  );
  const fullDetail = {
    ...detail,
    summaryMessage: expect.stringContaining(rationale),
    secondOpinionVerdicts: expect.arrayContaining(verdicts),
  };

  await enableExternalAccess(directory, false);
  const client = await connect(directory, port);
  const call = async (tool: string, args: Record<string, string | number>) => {
    const result = await client.callTool({ name: `pitchcrew_${tool}`, arguments: args });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    return result.structuredContent;
  };
  const job = await call('read_job', { cardId: card.id });
  const runResult = await call('read_run', { runId: run.id });
  const conversation = await call('read_conversation', { conversationId: detail.report.threadId });
  expect(job).toMatchObject({
    deepReview: fullDetail,
    nextReviewOffset: null,
  });
  expect(runResult).toMatchObject({ deepReview: fullDetail });
  expect(await call('read_run', { runId: run.id, subagentOffset: 11 })).toMatchObject({
    deepReview: { ...fullDetail, subagents: [] },
  });
  expect(conversation).toMatchObject({ deepReviews: [fullDetail] });
  for (const response of [job, runResult, conversation]) {
    const serialized = JSON.stringify(response);
    const reportAt = serialized.indexOf('"report":');
    expect(reportAt).toBeGreaterThan(0);
    const lead = serialized.slice(0, reportAt);
    expect(lead).toContain('"summaryMessage":');
    expect(lead).toContain('The complete rationale ends here.');
    expect(lead).toContain('"secondOpinionVerdicts":');
    for (const [perspective, verdict] of specialistVerdicts)
      expect(lead).toContain(
        `"perspective":"${perspective}","stage":"review","verdict":"${verdict}"`,
      );
  }
  expect(await call('read_job', { cardId: card.id, reviewOffset: 1 })).toMatchObject({
    deepReview: null,
    nextReviewOffset: null,
  });
  expect(daemon.service.board.list('approval')).toHaveLength(0);
}, 30000);

it('pages full conversation reviews and keeps review errors local', async () => {
  const { daemon, directory, port, request, card } = await deepReviewFixture();
  const path = `/cards/${card.id}/deep-reviews`;
  const { result: first } = await request<Run>(path, 'POST', {});
  await finish(request, first.id);

  const parentError = 'Fixture parent stderr: C:/private/parent.log';
  const childError = 'Fixture opinion stderr: C:/private/opinion.log';
  const demoRun = adapters.demo.run;
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    if (context.deepReview?.stage === 'review')
      throw new Error(context.deepReview.subagent ? childError : parentError);
    return demoRun(context);
  });
  const { result: second } = await request<Run>(path, 'POST', {
    requestedPerspectives: ['relevance'],
  });
  const board = daemon.service.board;
  await expect.poll(() => board.get<Run>('run', second.id).status).toBe('failed');
  const { result: localDetail } = await request<{
    report: DeepReview;
    subagents: ReviewSubagent[];
  }>(`${path}/${second.deepReviewId}`);
  expect(localDetail.report.error).toBe(parentError);
  expect(localDetail.subagents).toMatchObject([{ error: childError }]);

  await enableExternalAccess(directory, false);
  const client = await connect(directory, port);
  const call = async (tool: string, args: Record<string, string | number>) => {
    const result = await client.callTool({ name: `pitchcrew_${tool}`, arguments: args });
    const serialized = JSON.stringify(result);
    expect(result.isError, serialized).not.toBe(true);
    expect(serialized).not.toContain('C:/private/');
    return result.structuredContent;
  };
  const failure = {
    report: { id: second.deepReviewId, status: 'failed', error: 'Deep review failed.' },
    summaryMessage: expect.stringContaining('Deep review failed.'),
    subagents: [{ status: 'failed', error: 'Second opinion did not complete.' }],
  };
  expect(await call('read_job', { cardId: card.id })).toMatchObject({ deepReview: failure });
  expect(await call('read_run', { runId: second.id })).toMatchObject({
    deepReview: failure,
    run: { message: 'Deep review failed.' },
  });
  const conversationId = localDetail.report.threadId;
  expect(await call('read_conversation', { conversationId })).toMatchObject({
    deepReviews: [failure],
    nextReviewOffset: 1,
    items: expect.arrayContaining([
      expect.objectContaining({
        message: expect.objectContaining({
          content: expect.stringContaining(
            '**Deep resume review:** Deep review failed.\n\nOpen this job',
          ),
        }),
      }),
    ]),
  });
  expect(await call('read_conversation', { conversationId, subagentOffset: 1 })).toMatchObject({
    deepReviews: [{ ...failure, subagents: [] }],
    nextReviewOffset: 1,
  });
  expect(await call('read_conversation', { conversationId, reviewOffset: 1 })).toMatchObject({
    deepReviews: [
      { report: { id: first.deepReviewId, status: 'completed', after: expect.any(Object) } },
    ],
    nextReviewOffset: null,
  });
}, 30000);

it('starts an isolated deep review over stdio with all 11 optional opinions', async () => {
  const { daemon, directory, port, request, card } = await deepReviewFixture();
  await enableExternalAccess(directory, true);
  const client = await connect(directory, port);
  const board = daemon.service.board;
  for (const id of ['writer', 'reviewer']) {
    const role = board.get<Role>('role', id);
    board.record(
      'role',
      {
        ...role,
        browserMode: 'full',
        capabilities: { ...defaultCapabilities, computerUse: true, github: true },
      },
      'user',
      'Fixture enables browser and connector access for ordinary turns',
    );
  }
  const demoRun = adapters.demo.run;
  const stages = vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    const token = context.mcp.env.PITCHCREW_RUN_TOKEN!;
    expect(await daemon.service.agentCall(token, 'execution_access', {})).toMatchObject({
      toolPermissions: null,
    });
    for (const action of ['computer_access', 'connector_access', 'export', 'invoke'])
      await expect(daemon.service.agentCall(token, action, {})).rejects.toThrow(
        'not available in an isolated application run',
      );
    return demoRun(context);
  });

  const requestedPerspectives = Object.keys(reviewPerspectives);
  const start = (options: Record<string, unknown>) =>
    client.callTool({
      name: 'pitchcrew_start_deep_review',
      arguments: { cardId: card.id, ...options },
    });
  expect((await start({ requestedPerspectives: ['impact', 'impact'] })).isError).toBe(true);
  expect((await start({ requestedPerspectives: ['unknown'] })).isError).toBe(true);
  expect((await start({ browserMode: 'full' })).isError).toBe(true);
  expect(board.list('deep_review')).toHaveLength(0);

  const started = await start({ secondOpinions: false, requestedPerspectives });
  expect(started.isError, JSON.stringify(started.content)).not.toBe(true);
  const { runId, reviewId, threadId } = started.structuredContent as {
    runId: string;
    reviewId: string;
    threadId: string;
  };
  const snapshot = await finish(request, runId);
  expect(stages.mock.calls.map(([context]) => context.deepReview?.stage)).toEqual(
    expect.arrayContaining(['draft', 'review', 'recheck']),
  );
  expect(board.get<DeepReview>('deep_review', reviewId)).toMatchObject({
    runId,
    threadId,
    cardId: card.id,
    status: 'completed',
    options: { secondOpinions: true, requestedPerspectives },
  });
  expect(board.history(reviewId)).toContainEqual(
    expect.objectContaining({ actor: 'external-mcp', message: 'Requested deep resume review' }),
  );
  expect(board.history(threadId)).toContainEqual(
    expect.objectContaining({
      actor: 'external-mcp',
      message: 'Included Writer in the requested deep review',
    }),
  );
  const opinions = board.list<ReviewSubagent>('review_subagent');
  expect(opinions).toHaveLength(11);
  expect(opinions.map((opinion) => opinion.perspective).sort()).toEqual(
    [...requestedPerspectives].sort(),
  );
  expect(opinions.every((opinion) => opinion.status === 'completed')).toBe(true);
  expect(snapshot.approvals).toHaveLength(0);
  const result = await client.callTool({ name: 'pitchcrew_read_run', arguments: { runId } });
  expect(result.structuredContent).toMatchObject({
    run: { id: runId, cardId: card.id, status: 'completed' },
  });
}, 30000);

it('rejects a deep review while Writer is active and supports default second opinions after it finishes', async () => {
  const { daemon, directory, port, request, card } = await deepReviewFixture();
  await enableExternalAccess(directory, true);
  const client = await connect(directory, port);
  const demoRun = adapters.demo.run;
  let releaseWriter!: () => void;
  const writerGate = new Promise<void>((resolve) => {
    releaseWriter = resolve;
  });
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    if (context.role.id === 'writer') await writerGate;
    return demoRun(context);
  });
  const start = () =>
    client.callTool({
      name: 'pitchcrew_start_deep_review',
      arguments: { cardId: card.id, secondOpinions: true },
    });
  const writer = await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'writer' });
  try {
    expect(writer.response.status).toBe(202);
    expect(daemon.service.board.get<Run>('run', writer.result.id).status).toBe('running');
    const blocked = await start();
    expect(blocked.isError).toBe(true);
    expect(JSON.stringify(blocked.content)).toContain('Job run active');
    expect(daemon.service.board.list('deep_review')).toHaveLength(0);
  } finally {
    releaseWriter();
  }
  await finish(request, writer.result.id);

  const started = await start();
  expect(started.isError, JSON.stringify(started.content)).not.toBe(true);
  await finish(request, (started.structuredContent as { runId: string }).runId);
  const opinions = daemon.service.board.list<ReviewSubagent>('review_subagent');
  expect(opinions.map((opinion) => opinion.perspective).sort()).toEqual(['impact', 'relevance']);
  expect(opinions.every((opinion) => opinion.status === 'completed')).toBe(true);
}, 30000);

it('keeps host/origin, run, user and external credentials separate and rejects unadvertised actions', async () => {
  const { daemon, directory, cookie, request } = await setup();
  await enableExternalAccess(directory, true);
  const access = (await readExternalAccess(directory))!;
  const authorization = `Bearer ${access.token}`;
  const headers = {
    host: new URL(daemon.url).host,
    authorization,
    'content-type': 'application/json',
  };
  daemon.service.capabilities.set('crew-run-token', {
    runId: 'fixture-run',
    roleId: 'scout',
    cardId: null,
  });
  for (const method of ['GET', 'PUT'] as const)
    expect(
      (
        await daemon.app.inject({
          method,
          url: '/api/external-mcp/access',
          headers,
          ...(method === 'PUT' ? { payload: { enabled: true, write: true } } : {}),
        })
      ).statusCode,
    ).toBe(403);
  const info = await request<{ configuration: unknown; enabled: boolean; write: boolean }>(
    '/external-mcp/access',
  );
  expect(info.result).toMatchObject({ enabled: true, write: true });
  expect(JSON.stringify(info.result)).not.toContain(access.token);
  const { stdout } = await command(directory, 'config', '--port', new URL(daemon.url).port);
  expect(info.result.configuration).toEqual(JSON.parse(stdout));
  for (const extra of [
    { host: `localhost:${new URL(daemon.url).port}` },
    { origin: 'https://example.invalid' },
    { 'sec-fetch-site': 'cross-site' },
    { authorization: '' },
    { authorization: 'Bearer crew-run-token' },
  ]) {
    const response = await daemon.app.inject({
      method: 'POST',
      url: '/api/external-mcp',
      headers: { ...headers, ...extra },
      payload: '{',
    });
    expect(response.statusCode).toBe(403);
  }
  expect(
    (
      await daemon.app.inject({
        method: 'POST',
        url: '/api/external-mcp',
        headers: { host: headers.host, cookie, 'x-pitchcrew-client': 'ui' },
        payload: { action: 'status', input: {} },
      })
    ).statusCode,
  ).toBe(403);
  for (const url of ['/api/agent', '/api/cards', '/api/roles'])
    expect(
      (await daemon.app.inject({ method: 'POST', url, headers, payload: {} })).statusCode,
    ).toBe(403);
  const before = daemon.service.board.events();
  for (const action of [
    'export_packet',
    'decide_approval',
    'configure_role',
    'connector_call',
    'browser_action',
    'save_profile',
    'update_profile',
    'save_skill',
  ])
    expect(
      (
        await daemon.app.inject({
          method: 'POST',
          url: '/api/external-mcp',
          headers,
          payload: { action, input: {} },
        })
      ).statusCode,
    ).toBe(400);
  expect(daemon.service.board.events()).toEqual(before);
  expect(
    (await request('/external-mcp/access', 'PUT', { enabled: true, write: false })).response.status,
  ).toBe(200);
  expect(
    (
      await daemon.app.inject({
        method: 'POST',
        url: '/api/external-mcp',
        headers,
        payload: { action: 'status', input: {} },
      })
    ).statusCode,
  ).toBe(403);
  await disableExternalAccess(directory);
});

it('manages jobs, preserves busy checks and delegates visible crew work through actual stdio', async () => {
  const { daemon, directory, request } = await setup();
  await command(directory, 'enable', '--write');
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(22);
  expect(tools.map((tool) => tool.name)).toContain('pitchcrew_sync_profile_from_repo');
  const call = async <T>(name: string, input: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name: `pitchcrew_${name}`, arguments: input });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    return result.structuredContent as T;
  };
  const { card } = await call<{ card: Card }>('create_job', {
    company: 'Acme',
    title: 'Engineer',
    description: 'Fictional React role',
  });
  expect(daemon.service.board.history(card.id)[0].actor).toBe('external-mcp');
  const second = await call<{ card: Card }>('create_job', { company: 'Other', title: 'Designer' });
  const listed = await call<{ items: Card[]; nextOffset: number }>('list_jobs', { limit: 1 });
  expect(listed.items).toHaveLength(1);
  expect(listed.nextOffset).toBe(1);
  expect(
    (await call<{ items: Card[] }>('list_jobs', { query: 'acme' })).items.map((item) => item.id),
  ).toEqual([card.id]);
  await call('move_job', { cardId: card.id, state: 'shortlisted', reason: 'Relevant React role' });
  await call('update_job', {
    cardId: card.id,
    changes: { title: 'Senior Engineer' },
    reason: 'Corrected posting title',
  });
  expect((await call<{ card: Card }>('read_job', { cardId: card.id })).card.title).toBe(
    'Senior Engineer',
  );
  const { result: conversation } = await request<Conversation>('/conversations', 'POST', {
    title: 'Existing chat',
    participants: ['scout'],
    cardId: card.id,
  });
  const { conversation: created } = await call<{ conversation: Conversation }>(
    'create_conversation',
    { title: 'External research', participants: ['scout'] },
  );
  expect(created.createdBy).toBe('external-mcp');
  const { request: sent } = await call<{ request: ChatRequest }>('send_message', {
    conversationId: conversation.id,
    content: 'Explain the role.',
  });
  const message = daemon.service.board.get<ChatMessage>('message', sent.messageId);
  expect(message.content).toBe('[External MCP agent]\nExplain the role.');
  const started = await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some((run) => run.requestId === sent.id),
  );
  const runId = started.runs.find((run) => run.requestId === sent.id)!.id;
  const snapshot = await finish(request, runId);
  const run = snapshot.runs.find((item) => item.id === runId)!;
  expect((await call<{ run: Run }>('read_run', { runId: run.id })).run.status).toBe('completed');
  const history = await call<{ items: unknown[] }>('read_conversation', {
    conversationId: conversation.id,
  });
  expect(JSON.stringify(history)).toContain('Explain the role.');
  expect(JSON.stringify(history)).not.toContain('configuration');
  daemon.service.board.updateCard(card.id, { owner: 'scout' }, 'system', 'Fixture lock');
  for (const [name, input] of [
    ['move_job', { state: 'offer' }],
    ['delete_job', {}],
    ['update_job', { changes: { title: 'Busy edit' } }],
  ] as const)
    expect(
      (
        await client.callTool({
          name: `pitchcrew_${name}`,
          arguments: { ...input, cardId: card.id, reason: 'Fixture' },
        })
      ).isError,
    ).toBe(true);
  daemon.service.board.updateCard(card.id, { owner: null }, 'system', 'Fixture unlock');
  rewind(
    daemon.service.board,
    'run',
    { ...run, status: 'running' },
    'system',
    'Fixture active chat',
  );
  expect(
    (
      await client.callTool({
        name: 'pitchcrew_move_job',
        arguments: { cardId: card.id, state: 'offer', reason: 'Busy chat check' },
      })
    ).isError,
  ).toBe(true);
  const queue = await call<{ queue: { queues: { runs: Record<string, unknown>[] }[] } }>(
    'read_queue',
  );
  for (const item of queue.queue.queues)
    for (const active of item.runs) expect(active).not.toHaveProperty('configuration');
  daemon.service.board.record('run', run, 'system', 'Fixture finished chat');
  await call('delete_job', { cardId: second.card.id, reason: 'Duplicate fixture' });
  expect(
    daemon.service.board
      .history(second.card.id)
      .some((event) => event.actor === 'external-mcp' && 'deletedAt' in event.data),
  ).toBe(true);
  expect(await readFile(join(directory, 'external-mcp.json'), 'utf8')).not.toContain(
    'Explain the role.',
  );
});

// Loading examples exports real packet documents before the CLI and stdio children start.
it('provides the stable read-only evidence for all ten example-workspace evaluation answers', async () => {
  const { daemon, directory } = await setup();
  await daemon.service.loadExamples();
  await enableExternalAccess(directory);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const list = await client.callTool({ name: 'pitchcrew_list_jobs', arguments: { limit: 50 } });
  const jobs = (list.structuredContent as { items: { id: string }[] }).items;
  const cards: Card[] = [];
  for (const job of jobs) {
    const result = await client.callTool({
      name: 'pitchcrew_read_job',
      arguments: { cardId: job.id },
    });
    expect(result.isError).not.toBe(true);
    cards.push((result.structuredContent as { card: Card }).card);
  }
  const profile = await client.callTool({ name: 'pitchcrew_read_profile', arguments: {} });
  const source = (profile.structuredContent as { files: { content: string }[] }).files
    .map((file) => file.content)
    .join('\n');
  expect(source).toContain('profiling rendering');
  expect(source).toContain('reusable UI components');
  const answers = [
    cards.find((card) => card.state === 'lead')!.company,
    cards.find((card) => card.state === 'shortlisted')!.salary,
    cards.find((card) => card.state === 'in_review')!.company,
    cards.find((card) => card.state === 'agreed')!.title,
    cards.find((card) => card.state === 'awaiting_approval')!.company,
    cards.find((card) => card.state === 'interviewing')!.salary,
    String(
      cards.filter(
        (card) =>
          card.packet &&
          (card.fit ?? 0) >= 80 &&
          !['submitted', 'interviewing'].includes(card.state),
      ).length,
    ),
    cards
      .filter((card) => card.packet && card.salary.startsWith('$'))
      .sort(
        (a, b) =>
          Number(b.salary.split('–')[1].replace(/\D/g, '')) -
          Number(a.salary.split('–')[1].replace(/\D/g, '')),
      )[0]!.salary,
    String(
      cards.filter((card) => card.tags.includes('React') && card.location.startsWith('Remote'))
        .length,
    ),
    source.match(/^# (.+) \(example candidate\)/)![1],
  ];
  const evaluation = await readFile(
    new URL('./fixtures/external-evaluation.xml', import.meta.url),
    'utf8',
  );
  expect(answers).toEqual(
    [...evaluation.matchAll(/<answer>(.*?)<\/answer>/g)].map((match) => match[1]),
  );
}, 30000);

it('reads frozen export files with digests and exact bytes over read-only stdio without changing state', async () => {
  const { daemon, directory } = await setup();
  const { board } = daemon.service;
  const reviewed = (company: string) => {
    const created = board.createCard(cardInput.parse({ company, title: 'Engineer' }));
    board.record('card', { ...created, state: 'agreed', packet }, 'reviewer', 'Fictional review');
    reviewFixturePacket(board, created.id);
    return created;
  };
  const card = reviewed('Fictional Studio');
  const markdownOnly = board.requestApproval(reviewed('Other Studio').id);
  const pdf = Buffer.from('%PDF-1.4\nFictional resume\n%%EOF\n');
  const frozen = board.requestApproval(card.id, [
    {
      name: 'resume.pdf',
      mimeType: 'application/pdf',
      source: 'resume',
      bytes: pdf.toString('base64'),
      digest: digestBytes(pdf),
    },
  ]);
  await enableExternalAccess(directory);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const read = (approvalId: string) =>
    client.callTool({ name: 'pitchcrew_read_export_files', arguments: { approvalId } });
  const state = () => ({
    events: (board.db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n,
    approvals: board.list('approval'),
    card: board.get<Card>('card', card.id),
  });
  const before = state();

  const result = await read(frozen.id);
  expect(result.isError).not.toBe(true);
  const uri = `pitchcrew://approvals/${frozen.id}/files/resume.pdf`;
  expect(result.structuredContent).toEqual({
    approval: {
      id: frozen.id,
      cardId: card.id,
      status: 'pending',
      createdAt: frozen.createdAt,
      decidedAt: null,
      current: true,
    },
    files: [
      {
        name: 'resume.pdf',
        mimeType: 'application/pdf',
        source: 'resume',
        size: pdf.length,
        digest: digestBytes(pdf),
        uri,
      },
    ],
  });
  const content = result.content as { type: string; text?: string; resource?: unknown }[];
  expect(content[0].text).not.toContain(pdf.toString('base64'));
  expect(content[1]).toEqual({
    type: 'resource',
    resource: { uri, mimeType: 'application/pdf', blob: pdf.toString('base64') },
  });

  const unknown = await read(randomUUID());
  expect(unknown.isError).toBe(true);
  expect(JSON.stringify(unknown.content)).toContain('Export approval not found.');
  const notFrozen = await read(markdownOnly.id);
  expect(notFrozen.isError).toBe(true);
  expect(JSON.stringify(notFrozen.content)).toContain('has no frozen files');
  expect(state()).toEqual(before);

  board.decideApproval(frozen.id, false);
  expect((await read(frozen.id)).structuredContent).toMatchObject({
    approval: { status: 'rejected', current: false },
    files: [{ digest: digestBytes(pdf) }],
  });
}, 30000);

it('fetches external job links before supplied text and preserves provenance without adding duplicates', async () => {
  const { daemon, directory } = await setup();
  const { fetcher, calls } = recordedPostings();
  daemon.service.jobSources.fetch = fetcher;
  await enableExternalAccess(directory, true);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  expect(client.getInstructions()).toContain('verbatim');
  const tool = (await client.listTools()).tools.find(
    (tool) => tool.name === 'pitchcrew_create_job',
  )!;
  expect(tool.annotations?.openWorldHint).toBe(true);
  expect(tool.inputSchema.required ?? []).not.toContain('company');
  const result = await client.callTool({
    name: 'pitchcrew_create_job',
    arguments: { url: postingLinks.greenhouse.link, tags: ['React'] },
  });
  expect(result.isError).not.toBe(true);
  const { card } = result.structuredContent as { card: Card };
  expect(card).toMatchObject({
    state: 'lead',
    tags: ['React'],
    discovery: { provider: 'greenhouse', sourceId: 'link', jobId: '4010001001' },
    tracking: { jobIdentifier: '4010001001' },
  });
  expect(card.description).toContain('React');
  expect(card).not.toHaveProperty('sourceHtml');
  expect(calls.map((call) => call.url)).toEqual([postingLinks.greenhouse.endpoint]);
  expect(daemon.service.board.history(card.id)[0].actor).toBe('external-mcp');
  const duplicate = await client.callTool({
    name: 'pitchcrew_create_job',
    arguments: {
      url: postingLinks.greenhouse.link,
      company: 'Invented company',
      title: 'Invented title',
      description: 'A summary that must not replace fetched content.',
    },
  });
  expect(duplicate.structuredContent).toEqual({
    status: 'duplicate',
    duplicates: [{ id: card.id, state: 'lead' }],
  });
  expect(daemon.service.board.list<Card>('card').map(({ id }) => id)).toEqual([card.id]);
  expect(daemon.service.board.get<Card>('card', card.id)).toMatchObject(card);
});

it('uses the public structured-page Fetch from link feature for external jobs', async () => {
  const { daemon, directory } = await setup();
  const url = 'https://careers.example.com/jobs/frontend-engineer';
  daemon.service.jobSources.readPage = async () => ({
    url,
    html: await readFile(
      new URL('../../orchestrator/test/fixtures/job-pages/structured.html', import.meta.url),
      'utf8',
    ),
  });
  await enableExternalAccess(directory, true);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const result = await client.callTool({
    name: 'pitchcrew_create_job',
    arguments: { url, company: 'Wrong', title: 'Wrong', description: 'Wrong' },
  });
  expect(result.isError).not.toBe(true);
  const { card } = result.structuredContent as { card: Card };
  expect(card).toMatchObject({ company: 'Northwind', title: 'Frontend Engineer', url });
  expect(card.description).toContain('Build accessible interfaces.');
  expect(card.description).not.toBe('Wrong');
  expect(card.discovery).toBeUndefined();
});

it('creates a URL-only hosted Comeet job without configuring a source and redacts its public token', async () => {
  const { daemon, directory } = await setup();
  const token = new URL(postingLinks.comeetEmbed.link).searchParams.get('token')!;
  daemon.service.jobSources.readPage = async (url) => ({
    url,
    html: `<script>COMPANY_DATA = ${JSON.stringify({ company_uid: 'A1.B2C', token })};</script>`,
  });
  const { fetcher, calls } = recordedPostings();
  daemon.service.jobSources.fetch = fetcher;
  await enableExternalAccess(directory, true);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const result = await client.callTool({
    name: 'pitchcrew_create_job',
    arguments: { url: postingLinks.comeet.link },
  });
  expect(result.isError).not.toBe(true);
  const { card } = result.structuredContent as { card: Card };
  expect(card).toMatchObject({
    company: 'Wingtip Analytics',
    title: 'Senior Backend Engineer',
    discovery: { provider: 'comeet' },
  });
  expect(JSON.stringify(result)).not.toContain(token);
  expect(JSON.stringify(daemon.service.board.events())).not.toContain(token);
  expect(calls).toHaveLength(1);
  expect(await daemon.service.jobSources.list()).toEqual([]);
  daemon.service.jobSources.fetch = async () => {
    throw new Error('Offline');
  };
  const retry = await client.callTool({
    name: 'pitchcrew_create_job',
    arguments: { url: postingLinks.comeet.link },
  });
  expect(retry.structuredContent).toEqual({
    status: 'duplicate',
    duplicates: [{ id: card.id, state: 'lead' }],
  });
  expect(daemon.service.board.list('card')).toHaveLength(1);
});

it('requests original text after a failed external fetch and saves the supplied description verbatim', async () => {
  const { daemon, directory } = await setup();
  let reads = 0;
  daemon.service.jobSources.readPage = async () => {
    reads++;
    throw new Error('Fictional unreadable page');
  };
  await enableExternalAccess(directory, true);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const url = 'https://careers.example.com/jobs/backend-engineer';
  const call = (input: Record<string, unknown>) =>
    client.callTool({ name: 'pitchcrew_create_job', arguments: { url, ...input } });
  for (const input of [{}, { company: 'Acme', title: 'Engineer', description: '   ' }]) {
    const result = await call(input);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: 'needs_details',
      instruction: expect.stringContaining('verbatim'),
    });
    expect(daemon.service.board.list('card')).toHaveLength(0);
  }
  const description =
    'About the role\n\nBuild reliable systems — one at a time.\n\n• TypeScript\n• SQL\n\nשוויון הזדמנויות';
  const result = await call({ company: 'Acme', title: 'Engineer', description });
  expect(result.isError).not.toBe(true);
  const { card } = result.structuredContent as { card: Card };
  expect(card.description).toBe(description);
  expect(
    (await client.callTool({ name: 'pitchcrew_read_job', arguments: { cardId: card.id } }))
      .structuredContent,
  ).toMatchObject({ card: { description, url } });
  expect(reads).toBe(3);
  expect(daemon.service.board.history(card.id)[0].actor).toBe('external-mcp');
  expect(
    (await call({ company: 'Acme', title: 'Engineer', description: 'x'.repeat(20001) })).isError,
  ).toBe(true);
  expect(daemon.service.board.list('card')).toHaveLength(1);
});

it('keeps one-use Comeet tokens out of failed-fetch results and fallback cards', async () => {
  const { daemon, directory } = await setup();
  daemon.service.jobSources.fetch = async () =>
    new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  await enableExternalAccess(directory, true);
  const client = await connect(directory, Number(new URL(daemon.url).port));
  const token = new URL(postingLinks.comeetEmbed.link).searchParams.get('token')!;
  const call = (input: Record<string, unknown>) =>
    client.callTool({
      name: 'pitchcrew_create_job',
      arguments: { url: postingLinks.comeetEmbed.link, ...input },
    });
  const missing = await call({});
  expect(missing.isError).not.toBe(true);
  expect(missing.structuredContent).toMatchObject({ status: 'needs_details' });
  expect(JSON.stringify(missing)).not.toContain(token);
  const saved = await call({
    company: 'Wingtip',
    title: 'Engineer',
    description: 'Build reliable systems.\n\nRequirements:\n• TypeScript',
  });
  expect(saved.isError).not.toBe(true);
  expect(saved.structuredContent).toHaveProperty('card');
  expect(JSON.stringify(saved)).not.toContain(token);
  expect(JSON.stringify(daemon.service.board.events())).not.toContain(token);
});
it('prepares a brief through stdio and only confirms the current user-authorized decision', async () => {
  const { daemon, directory, port, request } = await setup();
  await enableExternalAccess(directory, true);
  const client = await connect(directory, port);
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name: `pitchcrew_${name}`, arguments: args });
  const card = daemon.service.createCard({
    company: 'Fictional Studio',
    title: 'Interface Engineer',
    description: 'Build accessible interfaces with React and TypeScript.',
    url: 'https://studio.example/jobs/interfaces',
  });
  const cardId = card.id;
  await request('/profile', 'PUT', {
    name: 'profile.md',
    content: '# Candidate\n- Built accessible interfaces with React and TypeScript.',
  });
  expect((await call('evaluate_job_fit', { cardId })).isError).toBe(true);
  const prepared = await call('prepare_application_brief', { cardId, roleId: 'writer' });
  expect(prepared.isError).not.toBe(true);
  const { runId, threadId } = prepared.structuredContent as { runId: string; threadId: string };
  await finish(request, runId);

  type Decision = { decisionId: string; authorizationMessage: string; context: ExtractedJob };
  const readJob = async () =>
    (await call('read_job', { cardId })).structuredContent as { briefDecision: Decision };
  const job = await readJob();
  expect(job).toMatchObject({
    card: { applicationContext: { brief: { responsibilities: expect.any(Array) } } },
    fitStatus: { score: null, latestRequest: null },
    briefDecision: { context: { form: { status: 'manual' } } },
  });
  const decision = job.briefDecision;
  expect((await call('prepare_application_brief', { cardId })).structuredContent).toMatchObject({
    runId: null,
    briefDecision: decision,
  });

  const sent = await call('send_message', {
    conversationId: threadId,
    content: decision.authorizationMessage,
  });
  const external = (sent.structuredContent as { request: ChatRequest }).request;
  const confirm = (authorized_by: string, decisionId = decision.decisionId) =>
    call('confirm_application_brief', { cardId, decisionId, authorized_by });
  expect((await confirm(external.messageId)).isError).toBe(true);
  const authorize = (content: string) =>
    request<ChatRequest>(`/conversations/${threadId}/messages`, 'POST', { content });
  const { result: approval, response } = await authorize(decision.authorizationMessage);
  expect(response.status).toBe(202);
  expect(approval.deliveries).toEqual([]);
  await expect
    .poll(
      () =>
        daemon.service.board.get<ChatRequest>('chat_request', external.id).deliveries[0]?.status,
    )
    .toBe('completed');

  const saved = daemon.service.board.get<Card>('card', cardId).applicationContext!;
  saveApplicationContext(
    daemon.service.board,
    cardId,
    saved.sourceRevision,
    saved.revision,
    {
      ...decision.context,
      brief: { ...decision.context.brief, qualifications: ['Updated qualifications.'] },
    },
    false,
  );
  const fresh = (await readJob()).briefDecision;
  expect(fresh.decisionId).not.toBe(decision.decisionId);
  expect((await confirm(approval.messageId)).isError).toBe(true);
  expect((await confirm(approval.messageId, fresh.decisionId)).isError).toBe(true);
  const { result: freshApproval } = await authorize(fresh.authorizationMessage);
  const confirmed = await confirm(freshApproval.messageId, fresh.decisionId);
  expect(confirmed.isError).not.toBe(true);
  expect(confirmed.structuredContent).toMatchObject({
    applicationContext: {
      confirmedAt: expect.any(String),
      provenance: 'user',
      form: { status: 'manual' },
    },
    briefDecision: null,
    request: { boardAction: 'fit', external: true },
  });
  expect((await confirm(freshApproval.messageId, fresh.decisionId)).isError).toBe(true);
  await expect
    .poll(async () => (await call('read_job', { cardId })).structuredContent)
    .toMatchObject({
      briefDecision: null,
      fitStatus: {
        score: expect.any(Number),
        latestRequest: { delivery: { status: 'completed' } },
      },
    });
}, 30000);

it('queues the same fit workflow for an extracted lead before its brief is confirmed', async () => {
  const { daemon, directory, port, request } = await setup();
  await enableExternalAccess(directory, true);
  const client = await connect(directory, port);
  const cardId = daemon.service.createCard({
    company: 'Fictional Workshop',
    title: 'Engineer',
    description: 'Build tools.',
  }).id;
  await request('/profile', 'PUT', { name: 'profile.md', content: '# Candidate\n- Built tools.' });
  const run = await daemon.service.extractApplicationContext(cardId, 'writer');
  await finish(request, run.id);
  const fit = await client.callTool({ name: 'pitchcrew_evaluate_job_fit', arguments: { cardId } });
  expect(fit.structuredContent).toMatchObject({
    request: { boardAction: 'fit', external: true },
  });
  await expect
    .poll(() => daemon.service.board.get<Card>('card', cardId).fit)
    .toEqual(expect.any(Number));
  expect(
    daemon.service.board.get<Card>('card', cardId).applicationContext?.confirmedAt,
  ).toBeUndefined();
}, 30000);
