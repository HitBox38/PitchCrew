import { adapters } from '@pitchcrew/adapters';
import type { RuntimeHealth, RuntimeId, Snapshot } from '@pitchcrew/core';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { CrewContext } from '../src/crew/types.ts';
import { runtimeMaintenanceHost } from '../src/runtime-maintenance/index.ts';
import { RuntimeMaintenanceStore } from '../src/runtime-maintenance/store.ts';
import { createDaemon } from '../src/server.ts';
import { snapshotRevision } from '../src/crew/snapshot-revision.ts';
import { heldTurns } from './helpers/held-turns.ts';
import { cleanup, isolateRuntimes, reservePort, resources } from './helpers/daemon.ts';

afterEach(cleanup);

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};
const health = (id: RuntimeId, available: boolean, version = ''): RuntimeHealth => ({
  id,
  available,
  version,
  detail: `Fixture ${available ? 'installed' : 'missing'}.`,
});
const checkedAt = '2026-11-01T00:00:00.000Z';
const saveHealth = (
  directory: string,
  lastHealth: RuntimeMaintenanceStore['state']['lastHealth'],
) => {
  const store = new RuntimeMaintenanceStore(directory);
  store.state.lastHealth = lastHealth;
  store.save();
};

/**
 * Starts a development daemon with saved runtime health, so its first runtime check runs after
 * startup; the test decides when that check answers.
 */
const start = async (
  lastHealth: RuntimeMaintenanceStore['state']['lastHealth'] = {
    demo: { available: true, version: 'Built in', checkedAt },
  },
) => {
  isolateRuntimes();
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-test-'));
  saveHealth(directory, lastHealth);
  const reservation = await reservePort();
  const daemon = await createDaemon({
    directory,
    port: reservation.port,
    seedSkills: false,
    dev: true,
    ui: false,
  });
  resources.push({ daemon, directory });
  await reservation.listen(daemon.http);
  const cookie = (await fetch(daemon.url)).headers.get('set-cookie')!.split(';')[0];
  const request = async <T>(path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${daemon.url}/api${path}`, {
      method,
      headers: { cookie, 'x-pitchcrew-client': 'ui', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { response, result: (await response.json()) as T };
  };
  const context = (daemon.service as unknown as { context: CrewContext }).context;
  const runtime = async (id: RuntimeId) =>
    (await request<Snapshot>('/snapshot')).result.runtimes.find((entry) => entry.id === id)!;
  return { daemon, directory, request, context, runtime };
};

it('becomes ready before the runtime check finishes and shows saved runtimes as Checking…', async () => {
  const codex = deferred<RuntimeHealth>();
  vi.spyOn(adapters.codex, 'detect').mockReturnValue(codex.promise);
  const { runtime, context } = await start({
    codex: { available: true, version: '9.9.9', checkedAt },
  });
  expect(await runtime('codex')).toMatchObject({
    available: true,
    version: '9.9.9',
    detail: 'Checking…',
  });
  expect(context.runtimesPending).toBe(true);
  codex.resolve(health('codex', true, '9.9.10'));
  await expect
    .poll(() => runtime('codex'))
    .toMatchObject({ version: '9.9.10', detail: 'Fixture installed.' });
  expect(context.runtimesPending).toBe(false);
});

it('starts no queued work before the first check, shows Checking runtimes…, then keeps saved order', async () => {
  const demo = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect').mockReturnValue(demo.promise);
  const turns = heldTurns();
  const { request, daemon } = await start();
  // One slot makes the launch order observable: the first saved queue starts first.
  daemon.service.configureQueue({ concurrency: 1 });
  for (const conversation of ['writer', 'scout'])
    expect(
      (await request(`/conversations/${conversation}/messages`, 'POST', { content: 'Fixture.' }))
        .response.status,
    ).toBe(202);
  const queues = (await request<Snapshot>('/snapshot')).result.queue!.queues;
  expect(queues.map((queue) => queue.reason)).toEqual(['Checking runtimes…', 'Checking runtimes…']);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(turns).toHaveLength(0);
  demo.resolve({ ...health('demo', true, 'Built in') });
  await expect.poll(() => turns.length).toBe(1);
  turns[0].complete();
  await expect.poll(() => turns.length).toBe(2);
  turns[1].complete();
  expect(turns.map((turn) => turn.context.role.id)).toEqual(queues.map((queue) => queue.threadId));
});

it('never launches a runtime that was saved as available but is now missing', async () => {
  const demo = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect').mockReturnValue(demo.promise);
  const turns = heldTurns();
  const { request, runtime } = await start();
  expect(await runtime('demo')).toMatchObject({ available: true, detail: 'Checking…' });
  await request('/conversations/writer/messages', 'POST', { content: 'Fixture.' });
  demo.resolve(health('demo', false));
  await expect
    .poll(async () => (await request<Snapshot>('/snapshot')).result.queue!.queues[0]?.reason)
    .toBe('Install the assigned runtime in Settings.');
  expect(turns).toHaveLength(0);
});

it('starts the scheduler while an account probe is still pending', async () => {
  const probe = vi
    .spyOn(runtimeMaintenanceHost, 'authenticate')
    .mockImplementation(
      (_config, signal) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('Closed.'))),
        ),
    );
  const { context } = await start();
  await expect.poll(() => probe.mock.calls.length).toBeGreaterThan(0);
  await expect.poll(() => context.schedulerTimer).toBeDefined();
});

it('keeps a manual Recheck that finishes after the startup check began', async () => {
  const startup = deferred<RuntimeHealth>();
  vi.spyOn(adapters.codex, 'detect')
    .mockReturnValueOnce(startup.promise)
    .mockResolvedValue(health('codex', true, '2.0.0'));
  const { daemon, runtime } = await start();
  await daemon.service.runtimeModels('codex', true);
  expect(await runtime('codex')).toMatchObject({ available: true, version: '2.0.0' });
  startup.resolve(health('codex', false));
  await daemon.service.runtimesChecked();
  expect(await runtime('codex')).toMatchObject({ available: true, version: '2.0.0' });
});

it('waits for a running check when closing and saves nothing after close', async () => {
  const codex = deferred<RuntimeHealth>();
  vi.spyOn(adapters.codex, 'detect').mockReturnValue(codex.promise);
  const { daemon, directory } = await start();
  resources.pop();
  let closed = false;
  const closing = daemon.close().then(() => (closed = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(closed).toBe(false);
  codex.resolve(health('codex', true, '3.0.0'));
  await closing;
  const saved = JSON.parse(
    await readFile(join(directory, 'runtime-maintenance.json'), 'utf8').catch(() => '{}'),
  );
  expect(saved.lastHealth?.codex).toBeUndefined();
});

it('checks runtimes before seeding the default roles on the first run and saves their health', async () => {
  isolateRuntimes();
  vi.spyOn(adapters.codex, 'detect').mockResolvedValue(health('codex', true, '1.0.0'));
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-test-'));
  const reservation = await reservePort();
  reservation.release();
  const daemon = await createDaemon({ directory, port: reservation.port, seedSkills: false });
  resources.push({ daemon, directory });
  expect(adapters.codex.detect).toHaveBeenCalledOnce();
  expect(daemon.service.runtimes.find((entry) => entry.id === 'codex')).toMatchObject({
    available: true,
    detail: 'Fixture installed.',
  });
  expect(daemon.service.board.list('role')).toHaveLength(8);
  expect(new RuntimeMaintenanceStore(directory).state.lastHealth.codex).toMatchObject({
    available: true,
    version: '1.0.0',
  });
});

it('becomes ready before checking when roles exist but no health was saved, and accepts messages meanwhile', async () => {
  const demo = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect').mockReturnValue(demo.promise);
  const turns = heldTurns();
  const { request, runtime } = await start({});
  expect(await runtime('demo')).toMatchObject({
    available: false,
    checking: true,
    detail: 'Checking…',
  });
  // Checking is not missing: the message keeps its recipient and waits in the queue.
  expect(
    (await request('/conversations/writer/messages', 'POST', { content: 'Fixture.' })).response
      .status,
  ).toBe(202);
  expect((await request<Snapshot>('/snapshot')).result.queue!.queues[0]?.reason).toBe(
    'Checking runtimes…',
  );
  demo.resolve(health('demo', true, 'Built in'));
  await expect.poll(() => turns.length).toBe(1);
  turns[0].complete();
  expect((await runtime('demo')).checking).toBeUndefined();
});

const queueReason = async (request: Awaited<ReturnType<typeof start>>['request']) =>
  (await request<Snapshot>('/snapshot')).result.queue!.queues[0]?.reason;
// Longer than one scheduler tick, which drains queued work once runtimes are checked.
const afterTick = () => new Promise((resolve) => setTimeout(resolve, 1300));

it('holds a runtime whose check is still running after another runtime check fails', async () => {
  const demo = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect').mockReturnValue(demo.promise);
  vi.spyOn(adapters.codex, 'detect').mockRejectedValue(new Error('Fixture probe failure.'));
  const turns = heldTurns();
  const { request, runtime } = await start({
    demo: { available: true, version: 'Built in', checkedAt },
    codex: { available: true, version: '9.9.9', checkedAt },
  });
  await request('/conversations/writer/messages', 'POST', { content: 'Fixture.' });
  await afterTick();
  expect(turns).toHaveLength(0);
  expect(await queueReason(request)).toBe('Checking runtimes…');
  // A failed check fails closed instead of keeping the saved, display-only health.
  await expect.poll(() => runtime('codex')).toMatchObject({ available: false });
  expect((await runtime('codex')).checking).toBeUndefined();
  demo.resolve(health('demo', true, 'Built in'));
  await expect.poll(() => turns.length).toBe(1);
  turns[0].complete();
});

it('lets work launch on the first answer while a later Recheck is still running', async () => {
  const startup = deferred<RuntimeHealth>();
  const recheck = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect')
    .mockReturnValueOnce(startup.promise)
    .mockReturnValueOnce(recheck.promise);
  const turns = heldTurns();
  const { request, daemon } = await start();
  const rechecked = daemon.service.runtimeModels('demo', true);
  await expect.poll(() => vi.mocked(adapters.demo.detect).mock.calls.length).toBe(2);
  // The older startup check answers first. Once a runtime has an answer, a Recheck in progress
  // holds nothing, as before checks moved after startup.
  startup.resolve(health('demo', true, 'Built in'));
  await daemon.service.runtimesChecked();
  await request('/conversations/writer/messages', 'POST', { content: 'Fixture.' });
  await expect.poll(() => turns.length).toBe(1);
  turns[0].complete();
  recheck.resolve(health('demo', true, 'Built in'));
  await rechecked;
});

it('keeps the last answer when a later Recheck fails, as before checks moved after startup', async () => {
  vi.spyOn(adapters.demo, 'detect')
    .mockResolvedValueOnce(health('demo', true, 'Built in'))
    .mockRejectedValueOnce(new Error('Fixture probe failure.'));
  const { daemon, runtime } = await start();
  await daemon.service.runtimesChecked();
  await expect(daemon.service.runtimeModels('demo', true)).rejects.toThrow(
    'Fixture probe failure.',
  );
  expect(await runtime('demo')).toMatchObject({ available: true });
  expect((await runtime('demo')).checking).toBeUndefined();
});

it('launches on no path until a check in this process finds the runtime installed', async () => {
  vi.spyOn(adapters.demo, 'detect')
    .mockResolvedValueOnce(health('demo', false))
    .mockResolvedValueOnce(health('demo', true, 'Built in'))
    .mockResolvedValueOnce(health('demo', false));
  const { daemon, context } = await start();
  await daemon.service.runtimesChecked();
  // Direct launch paths such as document correction use the guard without a queue check.
  const launch = () =>
    context.runtimeMaintenance.guard({ runtime: 'demo', model: '' }, async () => 'launched');
  await expect(launch()).rejects.toThrow('This runtime is not installed.');
  await daemon.service.runtimeModels('demo', true);
  // After the first installed answer, a later missing answer holds nothing, as before.
  await daemon.service.runtimeModels('demo', true);
  expect(context.runtimes.find((entry) => entry.id === 'demo')?.available).toBe(false);
  await expect(launch()).resolves.toBe('launched');
});

it('ends the check of a timed-out runtime once its executable setup verifies it', async () => {
  vi.spyOn(adapters.codex, 'detect')
    .mockResolvedValueOnce({ ...health('codex', false), timedOut: true })
    .mockResolvedValue(health('codex', true, '2.0.0'));
  const { daemon, request, runtime } = await start({
    codex: { available: true, version: '1.0.0', checkedAt },
  });
  await daemon.service.runtimesChecked();
  expect((await runtime('codex')).checking).toBe(true);
  expect((await request('/runtimes/codex/setup', 'PUT', { executable: null })).response.ok).toBe(
    true,
  );
  expect(await runtime('codex')).toMatchObject({ available: true, version: '2.0.0' });
  expect((await runtime('codex')).checking).toBeUndefined();
});

it('lets an automatic update check join the startup check instead of replacing it', async () => {
  const startup = deferred<RuntimeHealth>();
  const timedOut = { ...health('codex', false), timedOut: true };
  vi.spyOn(adapters.codex, 'detect')
    .mockReturnValueOnce(startup.promise)
    .mockResolvedValue(timedOut);
  const { daemon, runtime } = await start({
    codex: { available: true, version: '1.0.0', checkedAt },
  });
  const manager = daemon.service.runtimeMaintenance;
  manager.enabled = true;
  vi.spyOn(manager.host, 'resolve').mockRejectedValue(new Error('Fixture resolve.'));
  vi.spyOn(manager.host, 'latest').mockResolvedValue('1.0.0');
  const sweep = manager.check(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(adapters.codex.detect).toHaveBeenCalledOnce();
  startup.resolve(timedOut);
  await sweep;
  // The startup timeout policy still applies: the saved entry stays and is checked once more.
  expect(await runtime('codex')).toMatchObject({ version: '1.0.0', checking: true });
});

it('does not publish a model list for a runtime version that a newer check replaced', async () => {
  const listing = deferred<{ value: string; label: string }[]>();
  vi.spyOn(adapters.codex, 'detect')
    .mockResolvedValueOnce(health('codex', true, '1.0.0'))
    .mockResolvedValueOnce(health('codex', true, '1.0.0'))
    .mockResolvedValue(health('codex', true, '2.0.0'));
  vi.spyOn(adapters.codex, 'listModels').mockReturnValueOnce(listing.promise);
  const { daemon, context, runtime } = await start({
    codex: { available: true, version: '1.0.0', checkedAt },
  });
  await daemon.service.runtimesChecked();
  const models = daemon.service.runtimeModels('codex', true);
  await expect.poll(() => vi.mocked(adapters.codex.listModels!).mock.calls.length).toBe(1);
  await daemon.service.detect();
  listing.resolve([{ value: 'fixture-old-model', label: 'Fixture old model' }]);
  await models;
  expect(context.modelCatalogs.has('codex')).toBe(false);
  expect((await runtime('codex')).models.map((model) => model.value)).not.toContain(
    'fixture-old-model',
  );
});

it('keeps newer Recheck health and its model catalog when an older startup check finishes last', async () => {
  const demo = deferred<RuntimeHealth>();
  vi.spyOn(adapters.demo, 'detect').mockReturnValue(demo.promise);
  vi.spyOn(adapters.codex, 'detect')
    .mockResolvedValueOnce(health('codex', true, '1.0.0'))
    .mockResolvedValue(health('codex', true, '2.0.0'));
  const { daemon, directory, runtime, context } = await start({
    demo: { available: true, version: 'Built in', checkedAt },
    codex: { available: true, version: '1.0.0', checkedAt },
  });
  await expect.poll(() => runtime('codex')).toMatchObject({ version: '1.0.0' });
  await daemon.service.runtimeModels('codex', true);
  expect(context.modelCatalogs.has('codex')).toBe(true);
  demo.resolve(health('demo', true, 'Built in'));
  await daemon.service.runtimesChecked();
  expect(await runtime('codex')).toMatchObject({ version: '2.0.0' });
  expect(new RuntimeMaintenanceStore(directory).state.lastHealth.codex?.version).toBe('2.0.0');
  expect(context.modelCatalogs.has('codex')).toBe(true);
});

it('keeps the newer catalog when a superseded startup check answers after a Recheck', async () => {
  const startup = deferred<RuntimeHealth>();
  vi.spyOn(adapters.codex, 'detect')
    .mockReturnValueOnce(startup.promise)
    .mockResolvedValue(health('codex', true, '2.0.0'));
  const { daemon, context } = await start();
  await daemon.service.runtimeModels('codex', true);
  expect(context.modelCatalogs.has('codex')).toBe(true);
  startup.resolve(health('codex', true, '1.0.0'));
  await daemon.service.runtimesChecked();
  expect(context.modelCatalogs.has('codex')).toBe(true);
});

it('releases a timed-out runtime as soon as a Recheck answers', async () => {
  vi.spyOn(adapters.codex, 'detect')
    .mockResolvedValueOnce({ ...health('codex', false), timedOut: true })
    .mockResolvedValue(health('codex', true, '2.0.0'));
  const { daemon, context } = await start({
    codex: { available: true, version: '1.0.0', checkedAt },
  });
  await daemon.service.runtimesChecked();
  const config = { runtime: 'codex' as const, model: '' };
  expect(context.runtimeMaintenance.held(config)).toBe(true);
  await daemon.service.runtimeModels('codex', true);
  expect(context.runtimes.find((entry) => entry.id === 'codex')?.checking).toBeUndefined();
  expect(context.runtimeMaintenance.held(config)).toBe(false);
});

it('changes the workspace validator when only the pending runtime state changes', async () => {
  const { context } = await start();
  await context.runtimeCheck;
  const settled = await snapshotRevision(context);
  // Saved health and the runtime list can stay the same while the queue's reason changes.
  context.runtimesPending = true;
  expect(await snapshotRevision(context)).not.toBe(settled);
  context.runtimesPending = false;
  expect(await snapshotRevision(context)).toBe(settled);
});
