import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';
import { seedAttention, type AttentionFixture } from './fixtures/attention.ts';

// Crew's At work lens on the shared attention cast: Writer's two running jobs and its question at
// once, Scout's queued fits grouped as a wait for a slot, Corvid's failure leading to Home, the
// Submitter's browser request, the idle fold, job-queue menus, the proposal left to CrewWaiting,
// the roster below with its fixed statuses, the sidebar's ochre bead, and the phone at 390. Checks
// that only read run first; the last ones navigate.
let host: Awaited<ReturnType<typeof setup>>;
let fixture: AttentionFixture;
let browser: Browser;
let page: Page;
const problems: string[] = [];
/** Page errors and Base UI warnings fail the file, from every page it opens. */
const watch = (opened: Page) => {
  opened.setDefaultTimeout(15000);
  opened.on('pageerror', (error) => problems.push(error.message));
  opened.on('console', (message) => {
    if (message.text().includes('Base UI')) problems.push(message.text());
  });
  return opened;
};
/** The sidebar's Crew category starts closed; open it before the page loads. */
const openCrewCategory = (opened: Page) =>
  opened.addInitScript(() => {
    try {
      localStorage.setItem('pitchcrew-sidebar-category-crew-v1', 'true');
    } catch {
      /* The rows are still in the page, inside the closed category. */
    }
  });

beforeAll(async () => {
  host = await setup();
  fixture = await seedAttention(host.daemon.service);
  browser = await chromium.launch({ headless: true });
  page = watch(
    await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }),
  );
  await openCrewCategory(page);
  await page.goto(`${host.daemon.url}/crew`);
  await page.locator('.crew-lens-row').first().waitFor({ timeout: 30000 });
}, 90000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
}, 60000);

const row = (agent: string, opened = page) =>
  opened.locator(`.crew-lens-row[data-agent="${agent}"]`);
const entry = (agent: string, subject: string) =>
  row(agent).locator('.crew-lens-entry').filter({ hasText: subject });
/** Where a link leads: its path and the Needs you item it opens, if any. */
const target = async (href: string | null) => {
  const url = new URL(href ?? '', host.daemon.url);
  return { path: url.pathname, item: url.searchParams.get('item') };
};

test('groups the fits waiting for a slot and links the failure to Home', async () => {
  const group = row('scout').locator('.crew-lens-entry[data-group]');
  expect(await group.locator('.crew-lens-subject').textContent()).toBe(
    'Northwind, Kestrel AI, Tidepool',
  );
  expect(await group.locator('.crew-lens-detail').textContent()).toContain(
    'All 3 wait for a free work slot, not for Scout',
  );
  await group.locator('.crew-lens-open').click();
  await expect.poll(() => group.locator('.crew-lens-member').count()).toBe(3);
  expect(await group.locator('.crew-lens-member').first().getAttribute('href')).toBe('/queue');
  await group.locator('.crew-lens-open').click();
  const corvid = entry('scout', 'Corvid');
  expect(await corvid.getAttribute('data-state')).toBe('failed');
  expect(await corvid.locator('.clay-bead[data-tone="rose"]').count()).toBe(1);
  expect(await corvid.locator('.crew-lens-stamp [data-tone="rose"]').textContent()).toBe('failed');
  expect(await target(await corvid.locator('.crew-lens-open').getAttribute('href'))).toEqual({
    path: '/',
    item: `failure:${fixture.failedQueueId}`,
  });
});

test('keeps the roster: question first, other work named, Pause off while any run is running', async () => {
  const writer = page.locator('.crew-card.writer');
  const tray = writer.locator('.crew-status[data-kind="waiting"]');
  expect(await tray.textContent()).toContain('Waiting for your answer');
  expect(await tray.textContent()).toContain('Also working on 2 more jobs');
  await writer.getByRole('button', { name: 'Writer options', exact: true }).click();
  const pause = page.getByRole('menuitem', { name: /^(Pause|Resume) Writer$/ });
  expect(await pause.getAttribute('aria-disabled')).toBe('true');
  await page.keyboard.press('Escape');
  await pause.waitFor({ state: 'hidden' });
  // The sidebar puts the ochre wait before the plum spinner.
  const submitter = page.locator('.sidebar-crew-row[aria-label="Submitter, waiting for you"]');
  expect(await submitter.locator('.clay-bead[data-tone="ochre"]').count()).toBe(1);
  expect(await submitter.locator('.clay-job-spinner').count()).toBe(0);
  // The roster cards still open each agent's settings.
  await page.locator('.crew-card.scout .crew-card-name-button').click();
  await page.getByRole('dialog', { name: 'Scout', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close agent settings', exact: true }).click();
  await page.getByRole('dialog', { name: 'Scout', exact: true }).waitFor({ state: 'hidden' });
});

test('opens Home at the ask an entry waits on, not at Home’s top row', async () => {
  await entry('writer', 'Umbra Health').locator('.crew-lens-open').click();
  await page.locator('.needs-tray').waitFor();
  await expect
    .poll(() => page.locator('.needs-row[data-open]').getAttribute('data-needs-key'))
    .toBe(`question:${fixture.questionId}`);
});

test('logs no page errors or Base UI warnings', () => {
  expect(problems).toEqual([]);
});
