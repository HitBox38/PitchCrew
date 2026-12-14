import { afterEach, expect, it, vi } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { adapters } from '@pitchcrew/adapters';
import type { AgentTask, ChatContext, ChatRequest, Role, Snapshot } from '@pitchcrew/core';
import type { CrewContext } from '../src/crew/types.ts';
import { withRuntimeExecutables } from '../../adapters/src/process/executable.ts';
import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import { RuntimeMaintenanceStore } from '../src/runtime-maintenance/store.ts';
import { runtimeMaintenanceHost } from '../src/runtime-maintenance/index.ts';
import { createDaemon } from '../src/server.ts';
import { cleanup, resources, setup, waitForSnapshot } from './helpers/daemon.ts';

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
  expect(queue.limitThreadId).toBe(queue.tasks[0].threadId);
  expect(queue.runtimeHold).toEqual({ runtime: 'claude-code', roleId: 'writer' });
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

it('lets only the local user clear an unknown reset, retrying the same request once', async () => {
  const { daemon, request, directory, context, launch } = await fixture();
  launch.mockRejectedValue(
    new RuntimeLimitError({
      runtime: 'claude-code',
      resetAt: null,
      detail: 'Fixture quota; reset unavailable',
    }),
  );
  const sent = (
    await request<ChatRequest>('/conversations/writer/messages', 'POST', {
      content: 'Original task',
    })
  ).result;
  await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  expect(new RuntimeMaintenanceStore(directory).state.limits['claude-code'].resetAt).toBeNull();
  const denied = await fetch(`${daemon.url}/api/runtimes/claude-code/limit/clear`, {
    method: 'POST',
  });
  expect(denied.status).toBe(403);
  expect(context.runtimeMaintenance.limit('claude-code')).toBeDefined();
  expect(
    (await request('/runtimes/claude-code/limit/clear', 'POST', { runtime: 'codex' })).response
      .status,
  ).toBe(400);
  expect((await request('/runtimes/claude-code/limit/clear', 'POST', {})).response.status).toBe(
    200,
  );
  await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(2));
  await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  await daemon.service.tickRoutines();
  expect(launch).toHaveBeenCalledTimes(2);
  launch.mockResolvedValue({ reply: 'Recovered account' });
  expect((await request('/runtimes/claude-code/limit/clear', 'POST', {})).response.status).toBe(
    200,
  );
  await waitForSnapshot(
    request,
    (s) => s.chatRequests?.find((r) => r.id === sent.id)?.deliveries[0].status === 'completed',
  );
  expect(launch).toHaveBeenCalledTimes(3);
  expect(new RuntimeMaintenanceStore(directory).state.limits['claude-code']).toBeUndefined();
  expect(context.board.list<ChatRequest>('chat_request')).toHaveLength(1);
});
it('prunes expired holds from persistence while preserving unknown holds and user pauses', async () => {
  const { daemon, request, directory, context, launch, resetAt } = await fixture();
  await request('/conversations/writer/messages', 'POST', { content: 'Original task' });
  const held = await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const queue = held.queue!.queues.find((q) => q.pauseKind === 'limit')!;
  await request(`/queue/${encodeURIComponent(queue.id)}`, 'PUT', { action: 'pause' });
  context.runtimeMaintenance.holdLimit({
    runtime: 'codex',
    resetAt: null,
    detail: 'Unknown fixture hold',
  });
  vi.mocked(context.runtimeMaintenance.host.now).mockReturnValue(Date.parse(resetAt));
  await daemon.service.tickRoutines();
  const persisted = new RuntimeMaintenanceStore(directory).state.limits;
  expect(persisted['claude-code']).toBeUndefined();
  expect(persisted.codex.resetAt).toBeNull();
  expect(daemon.service.queue().queues.find((q) => q.id === queue.id)?.pauseKind).toBe('user');
  expect(launch).toHaveBeenCalledTimes(1);
});

it('recovers legacy holds on daemon restart and drains the original request once', async () => {
  const { daemon, request, port, directory } = await setup();
  const reset = new Date(2026, 11, 10, 12, 15);
  const detail =
    "You've hit your usage limit. Try again at Dec 10th, 2026 12:15 PM. Reset time unavailable.";
  const launch = vi
    .spyOn(adapters.demo, 'chat')
    .mockRejectedValueOnce(
      new RuntimeLimitError({ runtime: 'demo', resetAt: null, detail: 'Unknown fixture quota' }),
    )
    .mockResolvedValue({ reply: 'Recovered' });
  const sent = (
    await request<ChatRequest>('/conversations/scout/messages', 'POST', {
      content: 'Original task',
    })
  ).result;
  await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const manager = daemon.service.runtimeMaintenance;
  manager.holdLimit({ runtime: 'codex', resetAt: null, detail });
  const future = new Date(reset.getTime() + 86_400_000).toISOString();
  manager.holdLimit({ runtime: 'claude-code', resetAt: future, detail: 'Known future deadline' });
  await daemon.close();
  const now = vi.spyOn(runtimeMaintenanceHost, 'now').mockReturnValue(reset.getTime() - 1);
  const restored = await createDaemon({ directory, port, dev: true, ui: false, seedSkills: false });
  resources.find((resource) => resource.daemon === daemon)!.daemon = restored;
  const persisted = () => new RuntimeMaintenanceStore(directory).state.limits;
  expect(persisted().demo).toBeUndefined();
  expect(persisted().codex.resetAt).toBe(reset.toISOString());
  expect(persisted().codex.detail).not.toContain('Reset time unavailable');
  expect(restored.service.runtimeMaintenance.limit('claude-code')?.resetAt).toBe(future);
  now.mockReturnValue(reset.getTime());
  await restored.service.checkRuntimesAfterStartup();
  await restored.service.tickRoutines();
  expect(persisted().codex).toBeUndefined();
  await vi.waitFor(() =>
    expect(
      restored.service.board.get<ChatRequest>('chat_request', sent.id).deliveries[0].status,
    ).toBe('completed'),
  );
  await restored.service.tickRoutines();
  expect(launch).toHaveBeenCalledTimes(2);
});

it('a successful explicit recheck releases only the unknown hold it probed', async () => {
  const { daemon, request } = await setup();
  const manager = daemon.service.runtimeMaintenance;
  const tick = vi.spyOn(daemon.service, 'tickRoutines');
  const unknown = { runtime: 'demo', resetAt: null, detail: 'Unknown fixture quota' } as const;
  const future = { ...unknown, resetAt: new Date(Date.now() + 86_400_000).toISOString() };
  const recheck = async () =>
    expect((await request('/runtimes/demo/recheck', 'POST', {})).response.status).toBe(200);
  manager.holdLimit(unknown);
  const authenticate = vi.spyOn(manager.host, 'authenticate');
  const result = { checkedAt: new Date().toISOString(), instructions: '', detail: 'fixture' };
  authenticate.mockResolvedValue({ ...result, status: 'missing' });
  await recheck();
  expect(manager.limit('demo')).toEqual(unknown);
  authenticate.mockImplementationOnce(async () => {
    manager.holdLimit(future);
    return { ...result, status: 'authenticated' };
  });
  await recheck();
  expect(manager.limit('demo')).toEqual(future);
  await recheck();
  expect(manager.limit('demo')).toEqual(future);
  expect(tick).not.toHaveBeenCalled();
  manager.holdLimit(unknown);
  authenticate.mockResolvedValue({ ...result, status: 'authenticated' });
  await recheck();
  expect(manager.limit('demo')).toBeUndefined();
  expect(tick).toHaveBeenCalledOnce();
});
it('keeps a pinned chat held after a role-default switch and releases after its conversation override changes', async () => {
  const { daemon, request, context, launch } = await fixture();
  vi.spyOn(adapters.demo, 'chat').mockResolvedValue({ reply: 'Switched chat runtime' });
  const thread = daemon.service.createConversation({
    title: 'Pinned chat',
    participants: ['writer'],
  });
  await daemon.service.updateConversation(thread.id, {
    configurations: { writer: { runtime: 'claude-code', model: '', reasoning: null } },
  });
  const sent = (
    await request<ChatRequest>(`/conversations/${thread.id}/messages`, 'POST', {
      content: 'Original task',
    })
  ).result;
  await waitForSnapshot(
    request,
    (s) => s.queue?.queues.some((q) => q.pauseKind === 'limit') === true,
  );
  const role = context.board.get<Role>('role', 'writer');
  context.board.record('role', { ...role, runtime: 'demo' }, 'user', 'Switch fixture default');
  await daemon.service.tickRoutines();
  expect(context.board.get<ChatRequest>('chat_request', sent.id).deliveries[0].status).toBe(
    'queued',
  );
  expect(launch).toHaveBeenCalledTimes(1);
  const queue = () => daemon.service.queue().queues.find((lane) => lane.threadId === thread.id);
  expect(queue()?.runtimeHold).toEqual({
    runtime: 'claude-code',
    roleId: 'writer',
    conversationOverrideId: thread.id,
  });
  context.runtimeMaintenance.holdLimit({
    runtime: 'demo',
    resetAt: null,
    detail: 'Second fixture runtime is limited',
  });
  await daemon.service.updateConversation(thread.id, {
    configurations: { writer: { runtime: 'demo', model: '', reasoning: null } },
  });
  expect(queue()).toMatchObject({
    pauseKind: 'limit',
    reason: 'Second fixture runtime is limited',
    runtimeHold: { runtime: 'demo', roleId: 'writer', conversationOverrideId: thread.id },
  });
  expect((await request('/runtimes/demo/limit/clear', 'POST', {})).response.status).toBe(200);
  await waitForSnapshot(
    request,
    (s) => s.chatRequests?.find((r) => r.id === sent.id)?.deliveries[0].status === 'completed',
  );
  expect(context.runtimeMaintenance.limit('claude-code')).toBeDefined();
  expect(context.board.list<ChatRequest>('chat_request')).toHaveLength(1);
});
