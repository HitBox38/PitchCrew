import { adapters } from '@pitchcrew/adapters';
import type { RuntimeAdapter, RuntimeHealth } from '@pitchcrew/core';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { RuntimeMaintenanceStore } from '../../runtime-maintenance/store.ts';
import { checkRuntimesAfterStartup, restoreRuntimes, runtimeModels } from '../models.ts';
import type { CrewContext } from '../types.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const fixtureContext = (updating = () => false) => {
  const store = {
    state: {
      lastHealth: {
        codex: { available: true, version: '1.0.0', checkedAt: '2026-11-01T00:00:00.000Z' },
      },
    },
    save: vi.fn(),
  };
  return {
    dev: false,
    closing: false,
    directory: join(tmpdir(), 'pitchcrew-missing-fixture-directory'),
    runtimes: [],
    modelCatalogs: new Map(),
    modelRequests: new Map(),
    modelController: new AbortController(),
    runtimeMaintenance: {
      store,
      isUpdating: updating,
      metadata: (_id: string, action: () => Promise<unknown>) => action(),
    },
    drainTasks: vi.fn(async () => {}),
    drainConversationQueue: vi.fn(async () => {}),
  } as unknown as CrewContext & { runtimeMaintenance: { store: typeof store } };
};

it('keeps a timed-out runtime, holds it and checks it once more; a second timeout marks it unavailable', async () => {
  vi.useFakeTimers();
  for (const adapter of Object.values(adapters) as RuntimeAdapter[])
    vi.spyOn(adapter, 'detect').mockResolvedValue({
      id: adapter.id,
      available: false,
      version: '',
      detail: 'Fixture missing.',
    });
  const timeout: RuntimeHealth = {
    id: 'codex',
    available: false,
    version: '',
    detail: 'Install codex.',
    timedOut: true,
  };
  vi.mocked(adapters.codex.detect).mockResolvedValue(timeout);
  const context = fixtureContext();
  restoreRuntimes(context);
  await checkRuntimesAfterStartup(context);
  const codex = () => context.runtimes.find((runtime) => runtime.id === 'codex')!;
  expect(context.runtimesPending).toBe(false);
  expect(codex()).toMatchObject({ available: true, version: '1.0.0' });
  expect(codex().detail).toContain('Did not answer in time');
  expect(codex().checking).toBe(true);
  expect(context.runtimeMaintenance.store.state.lastHealth.codex?.version).toBe('1.0.0');
  expect(adapters.codex.detect).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(adapters.codex.detect).toHaveBeenCalledTimes(2);
  expect(codex()).toMatchObject({ available: false });
  expect(codex().detail).toContain('Recheck');
  expect(codex().checking).toBeUndefined();
});

it('applies a retry that answers and releases the runtime', async () => {
  vi.useFakeTimers();
  for (const adapter of Object.values(adapters) as RuntimeAdapter[])
    vi.spyOn(adapter, 'detect').mockResolvedValue({
      id: adapter.id,
      available: false,
      version: '',
      detail: 'Fixture missing.',
      ...(adapter.id === 'codex' && { timedOut: true }),
    });
  const context = fixtureContext();
  restoreRuntimes(context);
  await checkRuntimesAfterStartup(context);
  vi.mocked(adapters.codex.detect).mockResolvedValue({
    id: 'codex',
    available: true,
    version: '1.1.0',
    detail: 'Fixture installed.',
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(context.runtimes.find((runtime) => runtime.id === 'codex')).toMatchObject({
    available: true,
    version: '1.1.0',
  });
  expect(context.runtimes.some((runtime) => runtime.checking)).toBe(false);
});

const missingExcept = (id: string, health: Partial<RuntimeHealth>) => {
  for (const adapter of Object.values(adapters) as RuntimeAdapter[])
    vi.spyOn(adapter, 'detect').mockResolvedValue({
      id: adapter.id,
      available: false,
      version: '',
      detail: 'Fixture missing.',
      ...(adapter.id === id && health),
    });
};

it('checks again later when a sign-in or update holds the runtime at its retry', async () => {
  vi.useFakeTimers();
  missingExcept('codex', { timedOut: true });
  let updating = false;
  const context = fixtureContext(() => updating);
  restoreRuntimes(context);
  await checkRuntimesAfterStartup(context);
  const codex = () => context.runtimes.find((runtime) => runtime.id === 'codex')!;
  updating = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(adapters.codex.detect).toHaveBeenCalledTimes(1);
  expect(codex().checking).toBe(true);
  // The sign-in ends without verifying the runtime; the next retry checks it.
  updating = false;
  vi.mocked(adapters.codex.detect).mockResolvedValue({
    id: 'codex',
    available: true,
    version: '1.1.0',
    detail: 'Fixture installed.',
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(codex()).toMatchObject({ available: true, version: '1.1.0' });
  expect(codex().checking).toBeUndefined();
});

it('saves fresh health from a Recheck after a second timeout', async () => {
  vi.useFakeTimers();
  missingExcept('codex', { timedOut: true });
  const context = fixtureContext();
  restoreRuntimes(context);
  await checkRuntimesAfterStartup(context);
  await vi.advanceTimersByTimeAsync(60_000);
  const codex = () => context.runtimes.find((runtime) => runtime.id === 'codex')!;
  expect(codex()).toMatchObject({ available: false, timedOut: true });
  vi.mocked(adapters.codex.detect).mockResolvedValue({
    id: 'codex',
    available: true,
    version: '1.2.0',
    detail: 'Fixture installed.',
  });
  vi.spyOn(adapters.codex, 'listModels').mockResolvedValue([]);
  await runtimeModels(context, 'codex', true);
  expect(codex().timedOut).toBeUndefined();
  expect(context.runtimeMaintenance.store.state.lastHealth.codex?.version).toBe('1.2.0');
});

it('round-trips saved health and drops an invalid entry without losing the rest of the file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-runtime-store-'));
  try {
    const store = new RuntimeMaintenanceStore(directory);
    store.state.running.codex = 1234;
    store.state.lastHealth.codex = {
      available: true,
      version: '1.0.0',
      checkedAt: '2026-11-01T00:00:00.000Z',
    };
    store.save();
    expect(new RuntimeMaintenanceStore(directory).state.lastHealth).toEqual(store.state.lastHealth);
    await writeFile(
      store.path,
      JSON.stringify({ ...store.state, lastHealth: { codex: { available: 'yes' } } }),
    );
    const reloaded = new RuntimeMaintenanceStore(directory);
    expect(reloaded.state.running).toEqual({ codex: 1234 });
    expect(reloaded.state.lastHealth).toEqual({});
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
