import { afterEach, expect, it, vi } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { adapters } from '@pitchcrew/adapters';
import type { AgentTask, ChatContext, ChatRequest, Role, Snapshot } from '@pitchcrew/core';
import type { CrewContext } from '../src/crew/types.ts';
import { withRuntimeExecutables } from '../../adapters/src/process/executable.ts';
import { RuntimeMaintenanceStore } from '../src/runtime-maintenance/store.ts';
import { cleanup, setup, waitForSnapshot } from './helpers/daemon.ts';

afterEach(cleanup);
const fixture = async () => {
  const result = await setup();
  const context = (result.daemon.service as unknown as { context: CrewContext }).context;
  const role = context.board.get<Role>('role', 'writer');
  context.board.record(
    'role',
    { ...role, runtime: 'claude-code', model: '' },
    'user',
    'Fixture runtime',
  );
  context.runtimes = context.runtimes.filter((runtime) => runtime.id !== 'claude-code');
  context.runtimes.push({
    id: 'claude-code',
    available: true,
    version: 'fixture',
    detail: '',
    models: [],
    modelSource: 'fallback',
    modelDetail: '',
  });
  const folder = join(result.directory, 'node_modules', 'fixture');
  await mkdir(folder, { recursive: true });
  const script = join(folder, 'cli.js');
  const resetAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const shim = join(result.directory, 'fixture.cmd');
  await writeFile(shim, '"%dp0%/node_modules/fixture/cli.js" %*');
  await writeFile(
    script,
    `process.stdin.resume(); process.stdout.write(JSON.stringify({type:'result',is_error:true,result:"You've hit your weekly limit resets ${resetAt}"})); process.exit(1);`,
  );
  const native = adapters['claude-code'].chat;
  const launch = vi
    .spyOn(adapters['claude-code'], 'chat')
    .mockImplementation((ctx) =>
      withRuntimeExecutables({ 'claude-code': shim }, () => native(ctx)),
    );
  vi.spyOn(context.runtimeMaintenance.host, 'now').mockReturnValue(Date.now());
  return { ...result, context, launch, resetAt };
};

it('holds a fake-CLI failed follow-up queued, rejects repeated Resume, and releases once after reset', async () => {
  const { daemon, request, directory, context, launch, resetAt } = await fixture();
  let parent: ChatContext | undefined;
  let complete!: () => void;
  vi.spyOn(adapters.demo, 'chat').mockImplementation(
    (ctx) =>
      new Promise((resolve, reject) => {
        parent = ctx;
        complete = () => resolve({ reply: 'Done' });
        ctx.signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
      }),
  );
  await request('/conversations/scout/messages', 'POST', { content: 'Ask Writer' });
  await vi.waitFor(() => expect(parent).toBeDefined());
  await daemon.service.agentCall(parent!.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
    roleId: 'writer',
    mode: 'chat',
    content: 'Continue the interrupted task',
  });
  complete();
  const held = await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const queue = held.queue!.queues.find((q) => q.pauseKind === 'limit')!;
  expect(queue.tasks).toHaveLength(1);
  expect(queue.tasks[0]).toMatchObject({ status: 'queued', runId: null });
  expect(queue.reason).toContain(resetAt);
  context.board.rebuild();
  expect(context.board.get<AgentTask>('task', queue.tasks[0].id).status).toBe('queued');
  expect(launch).toHaveBeenCalledTimes(1);
  expect(new RuntimeMaintenanceStore(directory).state.limits['claude-code'].resetAt).toBe(resetAt);
  for (let i = 0; i < 3; i++) {
    expect(
      (await request(`/queue/${encodeURIComponent(queue.id)}`, 'PUT', { action: 'resume' }))
        .response.status,
    ).toBe(400);
    await daemon.service.tickRoutines();
  }
  expect(launch).toHaveBeenCalledTimes(1);
  expect(context.board.list<AgentTask>('task')).toHaveLength(1);
  expect(context.board.list<ChatRequest>('chat_request')).toHaveLength(1);
  const status = await daemon.service.externalCall('status', {});
  expect(
    (status.agents as Array<{ id: string }>).find((agent) => agent.id === 'writer'),
  ).toMatchObject({ available: false, usageLimit: { resetAt: resetAt } });
  launch.mockResolvedValue({ reply: 'Recovered' });
  vi.mocked(context.runtimeMaintenance.host.now).mockReturnValue(Date.parse(resetAt));
  await daemon.service.tickRoutines();
  await vi.waitFor(() =>
    expect(context.board.get<AgentTask>('task', queue.tasks[0].id).status).toBe('completed'),
  );
  await daemon.service.tickRoutines();
  expect(launch).toHaveBeenCalledTimes(2);
  expect(context.board.list<AgentTask>('task')).toHaveLength(1);
});

it('keeps the original message for retry, allows other runtimes, and resumes on an explicit runtime switch', async () => {
  const { daemon, request, context, launch } = await fixture();
  vi.spyOn(adapters.demo, 'chat').mockResolvedValue({ reply: 'Other runtime works' });
  const sent = (
    await request<ChatRequest>('/conversations/writer/messages', 'POST', {
      content: 'Original task',
    })
  ).result;
  const held = await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const queue = held.queue!.queues.find((q) => q.pauseKind === 'limit')!;
  expect(context.board.get<ChatRequest>('chat_request', sent.id).deliveries[0]).toMatchObject({
    status: 'queued',
    runId: null,
  });
  for (let i = 0; i < 3; i++)
    expect(
      (await request(`/chat-requests/${sent.id}`, 'PUT', { action: 'resume' })).response.status,
    ).toBe(400);
  await request('/conversations/scout/messages', 'POST', { content: 'Independent work' });
  await waitForSnapshot(request, (s) =>
    s.runs.some((run) => run.roleId === 'scout' && run.status === 'completed'),
  );
  expect(launch).toHaveBeenCalledTimes(1);
  const role = context.board.get<Role>('role', 'writer');
  context.board.record('role', { ...role, runtime: 'demo' }, 'user', 'Switch fixture runtime');
  await daemon.service.tickRoutines();
  const recovered = await waitForSnapshot(
    request,
    (s) => s.chatRequests?.find((r) => r.id === sent.id)?.deliveries[0].status === 'completed',
  );
  expect(recovered.chatRequests?.filter((r) => r.threadId === sent.threadId)).toHaveLength(1);
  expect(recovered.queue?.queues.find((q) => q.id === queue.id)?.pauseKind).toBeUndefined();
  expect(
    (await request<Snapshot>('/snapshot')).result.runtimes.find((r) => r.id === 'claude-code')
      ?.usageLimit,
  ).toBeDefined();
});

it('does not release a user pause when the reset arrives', async () => {
  const { daemon, request, context, launch, resetAt } = await fixture();
  await request('/conversations/writer/messages', 'POST', { content: 'Original task' });
  const held = await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const queue = held.queue!.queues.find((q) => q.pauseKind === 'limit')!;
  await request(`/queue/${encodeURIComponent(queue.id)}`, 'PUT', { action: 'pause' });
  vi.mocked(context.runtimeMaintenance.host.now).mockReturnValue(Date.parse(resetAt));
  await daemon.service.tickRoutines();
  expect(daemon.service.queue().queues.find((q) => q.id === queue.id)).toMatchObject({
    paused: true,
    pauseKind: 'user',
  });
  expect(launch).toHaveBeenCalledTimes(1);
});
