import { afterEach, expect, test } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { RuntimeMaintenanceStore } from '../../runtime-maintenance/store.ts';
import {
  RuntimeModelPreferencesReadError,
  RuntimeModelPreferencesStore,
} from '../../runtime-model-preferences/store.ts';
import { RuntimeSetupStore } from '../store.ts';

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) {
    if (
      dirname(resolve(folder)) !== resolve(tmpdir()) ||
      !basename(folder).startsWith('pitchcrew-retired-stores-')
    )
      throw new Error('Unsafe fixture cleanup path.');
    await rm(folder, { recursive: true, force: true });
  }
});

const workspace = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pitchcrew-retired-stores-'));
  folders.push(folder);
  return folder;
};

test('RuntimeSetupStore ignores retired gemini-cli and cursor-agent entries while preserving active paths', async () => {
  const dir = await workspace();
  const executable = resolve(dir, 'codex-fixture');
  await writeFile(
    join(dir, 'runtime-setup.json'),
    JSON.stringify({
      version: 1,
      paths: {
        codex: { path: executable, source: 'custom' },
        'gemini-cli': { path: resolve(dir, 'gemini'), source: 'custom' },
        'cursor-agent': { path: resolve(dir, 'cursor-agent'), source: 'custom' },
      },
      operations: {
        'gemini-cli': {
          id: '11111111-1111-4111-8111-111111111111',
          stage: 'succeeded',
          startedAt: '2026-10-01T00:00:00.000Z',
          finishedAt: '2026-10-01T00:01:00.000Z',
          detail: 'Installed.',
          output: '',
        },
      },
    }),
  );
  const store = new RuntimeSetupStore(dir);
  expect(store.paths()).toEqual({ codex: executable });
  expect(store.state.operations).toEqual({});
});

test('RuntimeMaintenanceStore strips retired runtime updates, limits, running locks and lastHealth', async () => {
  const dir = await workspace();
  await writeFile(
    join(dir, 'runtime-maintenance.json'),
    JSON.stringify({
      version: 1,
      automatic: false,
      nextCheckAt: null,
      updates: [
        {
          id: 'codex',
          status: 'current',
          installedVersion: '1.0.0',
          latestVersion: '1.0.0',
          checkedAt: '2026-10-01T00:00:00.000Z',
          lastSuccessAt: '2026-10-01T00:00:00.000Z',
          detail: 'Current.',
          installer: 'npm',
          canUpdate: false,
          manualCommand: '',
        },
        {
          id: 'gemini-cli',
          status: 'available',
          installedVersion: '0.62.0',
          latestVersion: '0.63.0',
          checkedAt: '2026-10-01T00:00:00.000Z',
          lastSuccessAt: '2026-10-01T00:00:00.000Z',
          detail: 'Update available.',
          installer: 'npm',
          canUpdate: true,
          manualCommand: '',
        },
      ],
      limits: {
        'cursor-agent': {
          runtime: 'cursor-agent',
          resetAt: null,
          detail: 'Retired limit.',
        },
      },
      running: { 'gemini-cli': 12345 },
      identities: { 'cursor-agent': 'retired-identity', codex: 'codex-identity' },
      lastHealth: {
        codex: { available: true, version: '1.0.0', checkedAt: '2026-10-01T00:00:00.000Z' },
        'gemini-cli': { available: true, version: '0.62.0', checkedAt: '2026-10-01T00:00:00.000Z' },
      },
    }),
  );
  const store = new RuntimeMaintenanceStore(dir);
  expect(store.state.automatic).toBe(false);
  expect(store.state.updates.map((entry) => entry.id)).toEqual(['codex']);
  expect(store.state.limits).toEqual({});
  expect(store.state.running).toEqual({});
  expect(store.state.identities).toEqual({ codex: 'codex-identity' });
  expect(Object.keys(store.state.lastHealth)).toEqual(['codex']);
});

test('RuntimeModelPreferencesStore ignores retired runtimes while still rejecting unknown corrupt keys', async () => {
  const dir = await workspace();
  await writeFile(
    join(dir, 'runtime-model-preferences.json'),
    JSON.stringify({
      version: 1,
      runtimes: {
        codex: { favorite: ['gpt-6.2-sol'], hidden: [], order: [], custom: [] },
        'gemini-cli': { favorite: ['pro'], hidden: [], order: [], custom: [] },
        'cursor-agent': { favorite: ['composer-2.5'], hidden: [], order: [], custom: [] },
      },
    }),
  );
  const store = new RuntimeModelPreferencesStore(dir);
  expect(store.current('codex').preferences.favorite).toEqual(['gpt-6.2-sol']);

  await writeFile(
    join(dir, 'runtime-model-preferences.json'),
    JSON.stringify({
      version: 1,
      runtimes: {
        'unknown-corrupt-runtime': { favorites: [], hidden: [], order: [], custom: [] },
      },
    }),
  );
  expect(() => store.current('codex')).toThrow(RuntimeModelPreferencesReadError);
});
