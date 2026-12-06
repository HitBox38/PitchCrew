import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { adapters, type RuntimeInstallation } from '../../adapters/src/index.ts';
import type { RuntimeInfo } from '@pitchcrew/core';
import { cleanup, setup } from './helpers/daemon.ts';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const capture = async (name: string) => {
  if (!process.env.PITCHCREW_SETTINGS_EVIDENCE) return;
  const directory = resolve(process.env.PITCHCREW_SETTINGS_EVIDENCE);
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(directory, name) });
};

const codex: RuntimeInfo = {
  id: 'codex',
  available: true,
  version: '1.0.0',
  detail: 'Fictional Codex installation',
  models: [],
  modelSource: 'none',
  modelDetail: '',
};
const installation: RuntimeInstallation = {
  executable: '/fixture/codex',
  realPath: '/fixture/codex',
  identity: 'fictional-npm',
  installer: 'npm',
  command: { file: '/fixture/npm', args: ['update'] },
  manualCommand: 'fixture manual update',
  detail: 'Verified fictional installer',
};
let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let finish: (() => void) | undefined;
const errors: string[] = [];
const manager = () => host.daemon.service.runtimeMaintenance;
const row = () => page.getByRole('article', { name: 'Codex', exact: true });
const open = async (query = 'section=runtimes') => {
  await page.goto(`${host.daemon.url}/settings?${query}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find a setting', exact: true }).waitFor();
  if (query.includes('section=runtimes')) await page.locator('#runtime-heading').waitFor();
};

beforeAll(async () => {
  host = await setup(false, { dev: false });
  host.daemon.service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  browser = await chromium.launch({ headless: true });
}, 60000);
beforeEach(async () => {
  errors.length = 0;
  manager().enabled = true;
  manager().authenticationEnabled = true;
  manager().clearAuthentication('codex');
  manager().context().runtimes = [
    structuredClone(codex),
    {
      ...codex,
      id: 'antigravity-cli',
      available: false,
      version: '',
      detail: 'Install the fictional CLI, then recheck.',
    },
  ];
  manager().store.state.updates = [];
  manager().configure(false);
  vi.spyOn(host.daemon.service, 'detect').mockImplementation(
    async () => manager().context().runtimes,
  );
  vi.spyOn(manager().host, 'detect').mockImplementation(async () => manager().context().runtimes);
  vi.spyOn(manager().host, 'resolve').mockResolvedValue(installation);
  vi.spyOn(manager().host, 'latest').mockResolvedValue('1.1.0');
  vi.spyOn(manager().host, 'authenticate').mockResolvedValue({
    status: 'missing',
    checkedAt: new Date().toISOString(),
    detail: 'Fictional sign-in needed',
    instructions: 'Sign in using your CLI, then recheck.',
    command: 'fixture login',
  });
  vi.spyOn(adapters.codex, 'detect').mockResolvedValue(codex);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
});
afterEach(async () => {
  finish?.();
  finish = undefined;
  await Promise.all(manager().active.values());
  await page?.close();
  vi.restoreAllMocks();
  expect(errors).toEqual([]);
});
afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('checks releases and updates from the collapsed row; progress survives navigation', async () => {
  const run = vi.spyOn(manager().host, 'run').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ code: 0, stdout: '', stderr: '' });
      }),
  );
  await open();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  const update = row().getByRole('button', { name: 'Update Codex to 1.1.0', exact: true });
  await update.waitFor();
  expect(await row().getByText('Update available: 1.1.0', { exact: true }).isVisible()).toBe(true);
  expect(await row().getByText('Verified fictional installer', { exact: true }).isVisible()).toBe(
    false,
  );
  expect(await row().getByText('Sign-in needed', { exact: true }).isVisible()).toBe(true);
  expect(await update.getAttribute('data-variant')).toBe('ghost');
  await capture('v6-fixture-runtime-update.png');
  vi.mocked(adapters.codex.detect)
    .mockResolvedValueOnce(codex)
    .mockResolvedValue({ ...codex, version: '1.1.0' });
  await update.click();
  await row().getByText('Installing update…', { exact: true }).waitFor();
  expect(run).toHaveBeenCalledTimes(1);
  expect(
    await row().getByRole('button', { name: 'Updating… Codex', exact: true }).isDisabled(),
  ).toBe(true);
  await page.getByRole('tab', { name: 'Updates', exact: true }).click();
  await page.getByRole('heading', { name: 'Pitchcrew updates' }).waitFor();
  await page.getByRole('link', { name: /Runtime updates/ }).click();
  await row().getByText('Installing update…', { exact: true }).waitFor();
  finish!();
  await row().getByText('Runtime updated', { exact: true }).waitFor();
  await row().getByText('Up to date', { exact: true }).waitFor();
  expect(await row().getByText('1.1.0', { exact: true }).isVisible()).toBe(true);
  expect(await row().getByText('Sign-in needed', { exact: true }).isVisible()).toBe(true);
}, 45000);

test('explains busy runtimes and shows a copyable manual command beside installer failures', async () => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as Window & { copiedRuntimeCommand?: string }).copiedRuntimeCommand = value;
        },
      },
    });
  });
  const busy = vi.spyOn(manager(), 'busy').mockReturnValue(['Scout is using this runtime.']);
  const run = vi
    .spyOn(manager().host, 'run')
    .mockResolvedValue({ code: 1, stdout: '', stderr: 'Fictional failure' });
  await manager().check();
  await open();
  const update = row().getByRole('button', { name: 'Update Codex to 1.1.0', exact: true });
  await update.waitFor();
  expect(await update.isDisabled()).toBe(true);
  expect(
    await row()
      .getByText(/Wait until this runtime is idle/)
      .isVisible(),
  ).toBe(true);
  expect(run).not.toHaveBeenCalled();
  busy.mockReturnValue([]);
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect.poll(() => update.isEnabled(), { timeout: 10000 }).toBe(true);
  await update.click();
  await row().getByText('Update failed', { exact: true }).waitFor();
  await row().getByRole('button', { name: 'Retry update Codex to 1.1.0', exact: true }).waitFor();
  expect(await page.getByText('Runtime update started', { exact: true }).count()).toBe(0);
  expect(
    await row()
      .getByText(/The installer failed/)
      .isVisible(),
  ).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  expect(await row().getByText('fixture manual update', { exact: true }).isVisible()).toBe(true);
  expect(
    await row()
      .getByRole('button', { name: 'Copy Manual update command', exact: true })
      .isVisible(),
  ).toBe(true);
  await row().getByRole('button', { name: 'Copy Manual update command', exact: true }).click();
  expect(
    await page.evaluate(
      () => (window as Window & { copiedRuntimeCommand?: string }).copiedRuntimeCommand,
    ),
  ).toBe('fixture manual update');
  expect(await row().getByText('Verified fictional installer', { exact: true }).isVisible()).toBe(
    false,
  );
  await row().getByRole('button', { name: 'Details for Codex', exact: true }).click();
  expect(await row().getByText('fixture manual update', { exact: true }).count()).toBe(1);
  await capture('v6-fixture-runtime-error.png');
}, 30000);

test('a failed update stays visible when its CLI is no longer detected', async () => {
  manager().context().runtimes = [
    { ...codex, available: false, version: '' },
    { ...codex, id: 'antigravity-cli', available: false, version: '' },
  ];
  manager().store.state.updates = [
    {
      id: 'codex',
      status: 'unknown',
      installedVersion: '1.0.0',
      latestVersion: null,
      checkedAt: null,
      lastSuccessAt: null,
      detail: 'Installer removed the executable before failing.',
      installer: 'manual',
      canUpdate: false,
      manualCommand: 'fixture reinstall',
      operation: {
        id: 'missing-after-failure',
        stage: 'failed',
        startedAt: '2026-01-01T00:00:00Z',
        finishedAt: '2026-01-01T00:00:01Z',
        detail: 'Reinstall the CLI, then recheck.',
        output: '',
      },
    },
  ];
  await open();
  await row().waitFor();
  expect(await row().getByText('Update failed', { exact: true }).isVisible()).toBe(true);
  expect(await page.getByText('1 runtime needs attention.', { exact: true }).isVisible()).toBe(
    true,
  );
  expect(
    await page.getByRole('article', { name: 'Antigravity CLI', exact: true }).isVisible(),
  ).toBe(false);
  await capture('v6-fixture-runtime-missing-after-failure.png');
}, 30000);
