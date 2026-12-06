import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Card, Run, WorkQueue } from '@pitchcrew/core';
import { setup, cleanup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let a: Card, b: Card, c: Card;
const errors: string[] = [];
beforeAll(async () => {
  host = await setup();
  const service = host.daemon.service;
  const now = new Date().toISOString();
  // Occupy the workspace slot so queued jobs wait deterministically in Up next.
  service.board.record('queue_settings', { id: 'workspace', concurrency: 1 }, 'user', 'Fixture');
  const activeThread = service.createConversation({
    title: 'Active research',
    participants: ['scout'],
    cardId: null,
  });
  const activeQueue: WorkQueue = {
    id: `conversation:${activeThread.id}`,
    cardId: null,
    threadId: activeThread.id,
    order: 1,
    paused: false,
    reason: '',
    updatedAt: now,
  };
  service.board.record('work_queue', activeQueue, 'system', 'Fixture active queue');
  const activeRun: Run = {
    id: randomUUID(),
    cardId: null,
    threadId: activeThread.id,
    roleId: 'scout',
    runtime: 'demo',
    status: 'running',
    mode: 'chat',
    message: 'Comparing job notes',
    startedAt: now,
    finishedAt: null,
    activity: [
      {
        id: randomUUID(),
        kind: 'tool',
        label: 'Comparing job notes',
        status: 'running',
        startedAt: now,
        finishedAt: null,
      },
    ],
  };
  service.board.record('run', activeRun, 'scout', 'Fixture active run');
  a = service.createCard({ company: 'Fictional A', title: 'Engineer' });
  b = service.createCard({ company: 'Fictional B', title: 'Designer' });
  c = service.createCard({ company: 'Fictional C', title: 'Manager' });
  service.queueBoardAction({ cardId: a.id, action: 'draft' });
  service.queueBoardAction({ cardId: a.id, action: 'review' });
  service.queueBoardAction({ cardId: b.id, action: 'fit' });
  service.queueBoardAction({ cardId: c.id, action: 'fit' });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${host.daemon.url}/queue`, { waitUntil: 'domcontentloaded' });
  await page.locator('.queue-card').first().waitFor({ state: 'attached', timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 60000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
});
test('reorders ready jobs with consecutive keyboard moves keeping focus, tail drag, and capacity save', async () => {
  await page.getByRole('heading', { name: 'Queue', exact: true }).waitFor();
  expect(await page.getByRole('heading', { name: 'Queue', exact: true }).count()).toBe(1);
  const ready = page.getByRole('region', { name: /^Up next/ });
  await page.screenshot({ path: '/tmp/pitchcrew-queue-upnext-desktop.png', fullPage: true });
  const cardC = ready.getByRole('article', { name: 'Fictional C: Manager' });
  const gripC = cardC
    .getByRole('button', { name: 'Reorder Fictional C: Manager, drag or use arrow keys' })
    .first();
  await gripC.focus();
  // Move Fictional C up twice consecutively without re-focusing; focus must stay on the grip.
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() =>
      host.daemon.service
        .queue()
        .queues.filter((q) => q.state === 'ready')
        .map((q) => q.cardId),
    )
    .toEqual([a.id, c.id, b.id]);
  await expect.poll(() => gripC.getAttribute('aria-disabled')).toBeNull();
  expect(await gripC.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() =>
      host.daemon.service
        .queue()
        .queues.filter((q) => q.state === 'ready')
        .map((q) => q.cardId),
    )
    .toEqual([c.id, a.id, b.id]);
  await expect.poll(() => gripC.getAttribute('aria-disabled')).toBeNull();
  expect(await gripC.evaluate((el) => el === document.activeElement)).toBe(true);
  // Drag Fictional C onto the bottom half of the last card (Fictional B) to drop at the tail.
  const cardB = ready.getByRole('article', { name: 'Fictional B: Designer' });
  const boxB = (await cardB.boundingBox())!;
  await gripC.dragTo(cardB, { targetPosition: { x: 40, y: Math.max(10, boxB.height - 6) } });
  await expect
    .poll(() =>
      host.daemon.service
        .queue()
        .queues.filter((q) => q.state === 'ready')
        .map((q) => q.cardId),
    )
    .toEqual([a.id, b.id, c.id]);
  await page.getByRole('button', { name: /^Capacity settings,/ }).click();
  await page.getByLabel('Concurrent work', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Save limit', exact: true }).click();
  await expect.poll(() => host.daemon.service.queue().concurrency).toBe(2);
});
test('returns an invalid stage move to its saved order and permits direct deliberate repeats', async () => {
  const card = page.getByRole('article', { name: 'Fictional A: Engineer' });
  // Direct Add action sits on the collapsed card footer without opening the step list first.
  await card.getByRole('button', { name: 'Add action', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add queued action' });
  await dialog.getByRole('combobox', { name: 'Action', exact: true }).click();
  await page.getByRole('option', { name: 'Review packet', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add to queue', exact: true }).click();
  await expect
    .poll(
      () =>
        host.daemon.service
          .queue()
          .queues.find((q) => q.cardId === a.id)
          ?.requests.filter((r) => r.boardAction === 'review').length,
    )
    .toBe(2);
  await dialog.waitFor({ state: 'hidden' });
  // Expand the collapsed step disclosure to inspect and reorder steps inside the job.
  await card.getByRole('button', { name: '3 steps', exact: true }).click();
  await card.getByRole('list', { name: 'Steps for Fictional A', exact: true }).waitFor();
  const review = card.locator('.queue-request').filter({ hasText: 'Review packet' }).first();
  await review.waitFor({ state: 'visible' });
  const response = page.waitForResponse(
    (r) => r.url().includes('/queue/requests/') && r.request().method() === 'PUT',
  );
  await review.getByRole('button', { name: 'Queued request actions', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Queued request actions', exact: true })
    .getByRole('menuitem', { name: 'Move up', exact: true })
    .click();
  expect((await response).status()).toBe(400);
  await expect
    .poll(() => card.locator('[aria-live="polite"]').textContent())
    .toBe('Couldn’t move Review packet');
  await expect
    .poll(() => card.locator('.queue-request').first().textContent())
    .toContain('Draft application');
  expect(
    host.daemon.service
      .queue()
      .queues.find((q) => q.cardId === a.id)
      ?.requests.map((r) => r.boardAction),
  ).toEqual(['draft', 'review', 'review']);
  // A one-step queue hides the useless disabled grip inside its step list.
  const second = page.getByRole('article', { name: 'Fictional B: Designer' });
  await second.getByRole('button', { name: '1 step', exact: true }).click();
  expect(await second.locator('.queue-request .queue-grip').count()).toBe(0);
  // Dismiss every toast (including stacked ones) and clear hover/focus before capturing screenshots.
  const toasts = page.locator('[data-slot="toast"]');
  for (let i = 0; i < 10 && (await toasts.count()) > 0; i++) {
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('[data-slot="toast-close"]')?.click();
    });
    await page.waitForTimeout(150);
  }
  await expect.poll(() => toasts.count()).toBe(0);
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(200);
  await page.screenshot({ path: '/tmp/pitchcrew-queue-desktop.png', fullPage: true });
});
test('keeps controls bounded on a narrow screen and respects reduced motion', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  // Use a tall 390px viewport so the inner scroll area shows all of Needs you and Working now.
  await page.setViewportSize({ width: 390, height: 1440 });
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(150);
  await page.screenshot({ path: '/tmp/pitchcrew-queue-mobile.png' });
  expect(errors).toEqual([]);
});
