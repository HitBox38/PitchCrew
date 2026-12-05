import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
const errors: string[] = [];
const shots = resolve('test-results/sidebar-redesign');
let capacity = 10;
let active = 0;

beforeAll(async () => {
  host = await setup();
  host.daemon.service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  host.daemon.service.board.record(
    'queue_settings',
    { id: 'workspace', concurrency: 10 },
    'user',
    'Layout fixture',
  );
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  page.on('pageerror', (error) => errors.push(error.message));
  // Exercise display scalability independently of the daemon's configured capacity limit.
  await page.route('**/api/snapshot?view=workspace', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const snapshot = await response.json();
    snapshot.queue = { ...snapshot.queue, concurrency: capacity, active };
    await route.fulfill({ json: snapshot });
  });
  await page.goto(host.daemon.url, { waitUntil: 'domcontentloaded' });
  await page.getByRole('banner', { name: 'Workspace controls' }).waitFor({ timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await mkdir(shots, { recursive: true });
}, 60000);

afterAll(async () => {
  // A route fetch can still be in flight when the test ends; drop it before closing the browser.
  await page?.unrouteAll({ behavior: 'ignoreErrors' });
  await browser?.close();
  await cleanup();
});

test('⌘/Ctrl+1–4 open Home, Pipeline, Crew and Profile', async () => {
  for (const [key, path] of [
    ['2', '/pipeline'],
    ['3', '/crew'],
    ['4', '/profile'],
    ['1', '/'],
  ] as const) {
    await page.keyboard.press(`Control+${key}`);
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
  }
  await page.getByRole('heading', { name: 'Needs you', level: 2 }).waitFor();
});
