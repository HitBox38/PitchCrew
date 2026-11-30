import type { Card } from '@pitchcrew/core';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let card: Card;
/** While set, every newly requested lazy JavaScript chunk fails like a stale or missing file. */
let blocking = false;
const blocked: string[] = [];
let reloads = 0;

beforeAll(async () => {
  host = await setup();
  host.daemon.service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  ({ result: card } = await host.request<Card>('/cards', 'POST', {
    company: 'Recovery Fixture (fictional)',
    title: 'Interface Engineer',
    description: 'Build interfaces.',
  }));
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  await page.route('**/assets/*.js', async (route) => {
    if (!blocking) return route.continue();
    blocked.push(new URL(route.request().url()).pathname);
    return route.abort('failed');
  });
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) reloads += 1;
  });
  await page.goto(host.daemon.url);
  await page.getByRole('region', { name: 'Needs you' }).waitFor({ timeout: 30000 });
  reloads = 0;
}, 60000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('the HTML entry gives feedback before JavaScript starts', async () => {
  const initial = await browser.newPage();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await initial.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    const navigation = initial.goto(host.daemon.url, { waitUntil: 'domcontentloaded' });
    await initial
      .getByRole('status')
      .filter({ hasText: 'Opening your local workspace…' })
      .waitFor({ timeout: 5000 });
    expect(await initial.locator('.skip-link').count()).toBe(0);
    release();
    await navigation;
    await initial.getByRole('region', { name: 'Needs you' }).waitFor({ timeout: 30000 });
  } finally {
    release();
    await initial.close();
  }
});

test('a slow initial workspace download shows loading feedback until it arrives', async () => {
  const initial = await browser.newPage({ viewport: { width: 375, height: 667 } });
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await initial.route(/\/assets\/App-[^/]+\.js$/, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await initial.goto(host.daemon.url, { waitUntil: 'domcontentloaded' });
    await initial
      .getByRole('status')
      .filter({ hasText: 'Opening your local workspace…' })
      .waitFor({ timeout: 5000 });
    expect(await initial.getByRole('banner', { name: 'Workspace controls' }).count()).toBe(0);
    release();
    await initial.getByRole('region', { name: 'Needs you' }).waitFor({ timeout: 30000 });
    expect(await initial.getByText('Opening your local workspace…').count()).toBe(0);
  } finally {
    release();
    await initial.close();
  }
});

test('a page that fails to load keeps the workspace and recovers only through a confirmed reload', async () => {
  const documentOrigin = await page.evaluate(() => performance.timeOrigin);
  blocking = true;
  // Pipeline's page has not loaded in this window yet, so its chunk is requested now.
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  const failure = page.getByRole('alert').filter({ hasText: 'This page didn’t load' });
  await failure.waitFor({ timeout: 15000 });
  expect(blocked.length).toBeGreaterThan(0);
  // The shell stays, nothing reloaded on its own, and no raw router error or address shows.
  expect(await page.getByRole('banner', { name: 'Workspace controls' }).count()).toBe(1);
  expect(await page.getByText('Something went wrong!').count()).toBe(0);
  expect(await failure.innerText()).not.toMatch(/dynamically imported|\/assets\//);
  // Chromium keeps a failed module graph for the window's life, so Try again is not offered.
  expect(await failure.getByRole('button', { name: 'Try again' }).count()).toBe(0);
  await failure.getByRole('button', { name: 'Technical details' }).click();
  await failure.getByLabel('Error details', { exact: true }).waitFor();
  expect(reloads).toBe(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentOrigin);

  blocking = false;
  await failure.getByRole('button', { name: 'Reload Pitchcrew…' }).click();
  await failure.getByText(/Unsent messages and unsaved edits in this window are lost/).waitFor();
  await failure.getByRole('button', { name: 'Reload', exact: true }).click();
  await page.getByRole('heading', { name: 'Pipeline', level: 1 }).waitFor({ timeout: 30000 });
  expect(reloads).toBe(1);
});

test('a job sheet that fails to load closes without taking down the workspace', async () => {
  // The confirmed reload above reopened Pipeline.
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  const job = page.locator(`#board-job-${card.id} .clay-job-card`);
  await job.waitFor({ timeout: 30000 });
  reloads = 0;
  blocking = true;
  await job.click();
  const dialog = page.getByRole('dialog', { name: 'Job details didn’t load' });
  await dialog.waitFor({ timeout: 15000 });
  await dialog.getByRole('button', { name: 'Reload Pitchcrew…' }).click();
  await dialog.getByRole('button', { name: 'Keep this window' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  // Pipeline and the app bar keep working after the failed sheet closes.
  await job.waitFor();
  expect(await page.getByRole('banner', { name: 'Workspace controls' }).count()).toBe(1);
  expect(reloads).toBe(0);
  blocking = false;
});

test('starts the job source alongside the sheet code and loads other sections on first visit', async () => {
  const fresh = await browser.newPage({ reducedMotion: 'reduce' });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await fresh.goto(host.daemon.url + '/pipeline');
    const job = fresh.locator(`#board-job-${card.id} .clay-job-card`);
    await job.waitFor({ timeout: 30000 });
    const sections: string[] = [];
    await fresh.route('**/assets/*.js', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const section = /\/(JobApplication|JobActivity)-/.exec(path)?.[1];
      if (section) sections.push(section);
      await held;
      await route.continue();
    });
    const source = fresh.waitForResponse(`${host.daemon.url}/api/cards/${card.id}`);
    await job.focus();
    await job.press('Enter');
    const sheet = fresh.getByRole('dialog', { name: 'Job details', exact: true });
    await sheet.getByRole('heading', { name: card.title }).waitFor();
    expect((await source).ok()).toBe(true);
    expect(await sheet.getByRole('tab').count()).toBe(0);
    release();
    await sheet.getByText(card.description, { exact: true }).waitFor();
    expect(sections).toEqual([]);
    await sheet.getByRole('tab', { name: 'Activity' }).click();
    await sheet.getByRole('button', { name: 'What you learned' }).waitFor();
    expect(sections).toEqual(['JobActivity']);
    await sheet.getByRole('tab', { name: 'Application' }).click();
    await sheet.locator('#job-section-brief').waitFor();
    expect(sections).toEqual(['JobActivity', 'JobApplication']);
  } finally {
    release();
    await fresh.close();
  }
}, 30000);
