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

it('checks runtimes before ready when no health was saved, so no runtime looks missing', async () => {
  vi.spyOn(adapters.demo, 'detect');
  const { context, runtime } = await start({});
  expect(adapters.demo.detect).toHaveBeenCalledOnce();
  expect(context.runtimesPending).toBeFalsy();
  expect(await runtime('demo')).toMatchObject({ available: true, version: 'Built in' });
});
