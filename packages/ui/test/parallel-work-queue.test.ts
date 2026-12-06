import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { setup, cleanup } from './helpers/daemon.ts';
import { seedParallelQueue } from './fixtures/parallel-queue.ts';

let browser: Browser;
let page: Page;
let host: Awaited<ReturnType<typeof setup>>;
let fixture: ReturnType<typeof seedParallelQueue>;
const errors: string[] = [];
beforeAll(async () => {
  host = await setup();
  fixture = seedParallelQueue(host.daemon.service);
  // Fill capacity so deterministic ready fixtures cannot dispatch.
  host.daemon.service.board.record(
    'queue_settings',
    { id: 'workspace', concurrency: 4 },
    'user',
    'Fixture limit',
  );
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().startsWith('Base UI:'))
      errors.push(message.text());
  });
  await page.goto(`${host.daemon.url}/queue`, { waitUntil: 'domcontentloaded' });
  await page.locator('.queue-card').first().waitFor({ state: 'attached', timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 60000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
});
test('distinguishes slots from parallel agent runs, background routines, ready and paused queues', async () => {
  const working = page.getByRole('region', { name: /^Working now/ });
  await working.getByRole('article').first().waitFor();
  expect(await working.getByRole('article').count()).toBe(3);
  expect(await working.locator('.queue-agent-run').count()).toBe(5);
  expect(await working.textContent()).toContain('5 agent runs');
  expect(await page.getByRole('button', { name: /^Capacity settings,/ }).textContent()).toContain(
    '4 of 4',
  );
  expect(await page.locator('.queue-background-note').textContent()).toContain(
    '1 background routine',
  );
  expect(await page.getByRole('region', { name: /^Up next/ }).textContent()).toContain(
    'Maple Systems',
  );
  const paused = page.getByRole('region', { name: /^Paused/ });
  expect(await paused.textContent()).toContain('Offer comparison');
  expect(
    await working
      .getByRole('article', { name: 'Northstar Labs: Product Engineer' })
      .getByRole('link', { name: 'View Scout activity' })
      .getAttribute('href'),
  ).toContain(`run=${fixture.scout.id}`);
  expect(await page.getByText('Reserved review seat', { exact: true }).count()).toBe(0);
  await page.screenshot({ path: '/tmp/pitchcrew-parallel-queue-desktop.png' });
  // Capture dark mode and mobile views of Working now + Up next + Paused.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.screenshot({ path: '/tmp/pitchcrew-parallel-queue-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.screenshot({ path: '/tmp/pitchcrew-parallel-queue-mobile.png' });
  await page.setViewportSize({ width: 1440, height: 1000 });
});
test('edits capacity from the header without interrupting active work and returns focus', async () => {
  const trigger = page.getByRole('button', { name: /^Capacity settings,/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Capacity settings', exact: true });
  const input = panel.getByRole('spinbutton', { name: 'Concurrent work', exact: true });
  await input.fill('0');
  expect(await panel.getByRole('button', { name: 'Save limit' }).isDisabled()).toBe(true);
  await input.fill('3');
  await panel.getByRole('button', { name: 'Save limit' }).click();
  await expect.poll(() => host.daemon.service.queue().concurrency).toBe(3);
  expect(host.daemon.service.queue().active).toBe(4);
  await expect
    .poll(() => trigger.evaluate((element) => element === document.activeElement))
    .toBe(true);
  await trigger.click();
  expect(await panel.textContent()).toContain('Running work will finish before new work starts.');
  await expect.poll(() => panel.evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
  await page.screenshot({ path: '/tmp/pitchcrew-queue-capacity-popover.png' });
  await input.fill('4');
  await panel.getByRole('button', { name: 'Save limit' }).click();
  await expect.poll(() => host.daemon.service.queue().concurrency).toBe(4);
});
test('scopes Pause, Resume and Stop in the running-card menu to the selected queue', async () => {
  const card = page.getByRole('article', { name: 'Northstar Labs: Product Engineer' });
  const trigger = card.getByRole('button', { name: /^Queue actions for/ });
  const selected = () =>
    host.daemon.service.queue().queues.find((queue) => queue.id === fixture.first.id)!;
  for (const [label, command] of [
    ['Pause queue', 'pause'],
    ['Resume queue', 'resume'],
    ['Stop current work', 'stop'],
    ['Resume queue', 'resume'],
  ] as const) {
    if (command === 'resume') {
      await trigger.focus();
      await page.keyboard.press('Enter');
    } else await card.locator('.queue-running-card-heading').click({ button: 'right' });
    const response = page.waitForResponse(
      (result) =>
        result.url().endsWith(`/queue/${encodeURIComponent(fixture.first.id)}`) &&
        result.request().method() === 'PUT',
    );
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    const result = await response;
    expect(result.status()).toBe(200);
    expect(result.request().postDataJSON()).toEqual({ action: command });
    expect(selected().paused).toBe(command !== 'resume');
    await page
      .locator('[data-slot="context-menu-content"], [data-slot="dropdown-menu-content"]')
      .waitFor({ state: 'detached' });
    expect(
      host.daemon.service
        .queue()
        .queues.filter((queue) => queue.state === 'running' && queue.id !== fixture.first.id)
        .every((queue) => !queue.paused),
    ).toBe(true);
  }
});

test('shows ready queues in the widget and opens a selected job or exact agent activity', async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const trigger = page.getByRole('button', { name: /^Work queue:/ });
  await trigger.click();
  const panel = page.getByRole('dialog', { name: 'Work queue', exact: true });
  const ready = panel.getByRole('region', { name: 'Up next queues' });
  await ready
    .getByRole('button', { name: 'Open Maple Systems: Product Engineer', exact: true })
    .click();
  const details = page.getByRole('dialog', { name: 'Job details', exact: true });
  await details.waitFor();
  expect(await details.textContent()).toContain('Maple Systems');
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  await trigger.click();
  const activity = panel.getByRole('link', {
    name: 'View Scout activity for Northstar Labs: Product Engineer',
    exact: true,
  });
  expect(await activity.getAttribute('href')).toContain(`run=${fixture.scout.id}`);
  await activity.click();
  await page.waitForURL(`**/chat/${fixture.first.threadId}?run=${fixture.scout.id}`);
  await page.goto(`${host.daemon.url}/queue`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('region', { name: /^Working now/ }).waitFor();
});

test('surfaces a forwarded question in Needs you above Working now without using another slot', async () => {
  const answerThread = fixture.addWaitingQuestion();
  const needs = page.getByRole('region', { name: /^Needs you/ });
  const card = needs.getByRole('article', { name: 'Willow Robotics: Product Engineer' });
  await card.waitFor();
  expect(await card.textContent()).toContain('Which location would you prefer?');
  const working = page.getByRole('region', { name: /^Working now/ });
  const [needsBox, workingBox] = await Promise.all([needs.boundingBox(), working.boundingBox()]);
  expect(needsBox!.y).toBeLessThan(workingBox!.y);
  expect(await page.getByRole('button', { name: /^Capacity settings,/ }).textContent()).toContain(
    '4 of 4',
  );
  await card.getByRole('button', { name: 'Answer', exact: true }).click();
  await page.waitForURL(`**/chat/${answerThread}`);
  expect(errors).toEqual([]);
});

test('edits and removes a queued request from its menu while preserving keyboard focus', async () => {
  await page.goto(`${host.daemon.url}/queue`, { waitUntil: 'domcontentloaded' });
  const card = page.getByRole('article', { name: 'Offer comparison', exact: true });
  await card.getByRole('button', { name: 'Edit step', exact: true }).click();
  const request = card.locator('.queue-request');
  await request.waitFor({ state: 'visible' });
  const trigger = request.getByRole('button', { name: 'Queued request actions', exact: true });
  await request.locator('.queue-request-title').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit message', exact: true }).click();
  const editor = request.getByRole('textbox', { name: 'Edit queued message', exact: true });
  await expect
    .poll(() => editor.evaluate((element) => element === document.activeElement))
    .toBe(true);
  await editor.fill('Compare compensation and growth opportunities');
  const save = page.waitForResponse(
    (result) => result.url().includes('/chat-requests/') && result.request().method() === 'PUT',
  );
  await request.getByRole('button', { name: 'Save message', exact: true }).click();
  expect((await save).status()).toBe(200);
  await editor.waitFor({ state: 'hidden' });
  await expect
    .poll(() => request.textContent())
    .toContain('Compare compensation and growth opportunities');
  await expect
    .poll(() => trigger.evaluate((element) => element === document.activeElement))
    .toBe(true);
  expect(await request.getByRole('list', { name: 'Assigned agents' }).textContent()).toContain(
    'Writer',
  );
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Remove request', exact: true }).press('Enter');
  await expect
    .poll(() => host.daemon.service.queue().queues.some((queue) => queue.id === fixture.paused.id))
    .toBe(false);
  expect(errors).toEqual([]);
});
