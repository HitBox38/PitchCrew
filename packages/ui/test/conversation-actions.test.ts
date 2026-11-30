import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { AgentTask, Conversation } from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { setup, cleanup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let conversation: Conversation;
const errors: string[] = [];
const archivedGroup = () => page.getByRole('button', { name: 'Archived', exact: true });
/** Archived chats sit in a collapsible Chats sub-group that only exists while it has rows. */
const showArchived = async () => {
  await archivedGroup().waitFor();
  if ((await archivedGroup().getAttribute('aria-expanded')) !== 'true')
    await archivedGroup().click();
};
/** After archiving, the chat is listed only inside the expanded Archived group. */
const expectArchived = async () => {
  await showArchived();
  const group = page.locator('.conversation-group').filter({ has: archivedGroup() });
  await group.getByRole('link', { name: conversation.title, exact: true }).waitFor();
  expect(await menu().count()).toBe(1);
};
const menu = () =>
  page.getByRole('button', { name: `Actions for ${conversation.title}`, exact: true });

beforeAll(async () => {
  host = await setup();
  conversation = host.daemon.service.createConversation({
    title: 'Fictional sidebar topic',
    participants: ['scout'],
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(host.daemon.url, { waitUntil: 'domcontentloaded' });
  await page
    .locator(`#conversation-actions-${conversation.id}`)
    .waitFor({ state: 'attached', timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 60000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('loads finished follow-up instructions together when the Work pane opens', async () => {
  const parentRunId = randomUUID();
  const contents = ['Review fictional follow-up one.', 'Review fictional follow-up two.'];
  for (const content of contents) {
    const saved: AgentTask = {
      id: randomUUID(),
      parentRunId,
      rootRunId: parentRunId,
      roleId: 'scout',
      cardId: null,
      mode: 'chat',
      trigger: 'invoke',
      threadId: conversation.id,
      content,
      status: 'completed',
      runId: null,
      error: '',
      createdAt: new Date().toISOString(),
    };
    host.daemon.service.board.record('task', saved, 'scout', 'Fictional saved follow-up');
  }
  const matchesTaskContents = (url: URL) => url.pathname === '/api/tasks/content';
  let requests = 0;
  await page.route(matchesTaskContents, async (route) => {
    requests += 1;
    if (requests === 1) await route.fulfill({ status: 503, json: { error: 'Fixture failure' } });
    else await route.continue();
  });
  try {
    await page.goto(`${host.daemon.url}/chat/${conversation.id}`);
    const work = page.getByRole('tab', { name: /^Crew work/ });
    await work.waitFor();
    expect(requests).toBe(0);
    await work.click();
    await page.getByRole('button', { name: 'Retry loading saved follow-ups' }).click();
    for (const content of contents) await page.getByText(content, { exact: true }).waitFor();
    expect(requests).toBe(2);
  } finally {
    await page.unroute(matchesTaskContents);
    await page.goto(host.daemon.url);
  }
});

test('right-click conversation actions preserve the page and retain deletion confirmation', async () => {
  const link = () => page.getByRole('link', { name: conversation.title, exact: true });
  await link().click({ button: 'right' });
  await page.getByRole('menu', { name: 'Conversation actions', exact: true }).waitFor();
  expect(await page.getByRole('menu', { name: 'Workspace actions', exact: true }).count()).toBe(0);
  await page.getByRole('menuitem', { name: 'Archive conversation', exact: true }).click();
  await expectArchived();
  expect(new URL(page.url()).pathname).toBe('/');
  await link().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restore conversation', exact: true }).click();
  await expect
    .poll(
      () => host.daemon.service.board.get<Conversation>('conversation', conversation.id).archived,
    )
    .toBe(false);
  await expect.poll(() => archivedGroup().count()).toBe(0);
  await link().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete conversation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete this conversation?' });
  const keep = dialog.getByRole('button', { name: 'Keep conversation' });
  await expect
    .poll(() => keep.evaluate((element) => element === document.activeElement))
    .toBe(true);
  await keep.click();
  await dialog.waitFor({ state: 'detached' });
  await expect
    .poll(() => menu().evaluate((element) => element === document.activeElement))
    .toBe(true);
});

test('archives and restores from the sidebar without navigating, then confirms deletion of the selected chat', async () => {
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Archive conversation', exact: true }).click();
  await expectArchived();
  expect(new URL(page.url()).pathname).toBe('/');
  await menu().click();
  await page.getByRole('menuitem', { name: 'Restore conversation', exact: true }).click();
  await expect
    .poll(
      () => host.daemon.service.board.get<Conversation>('conversation', conversation.id).archived,
    )
    .toBe(false);
  await expect.poll(() => archivedGroup().count()).toBe(0);
  await page.getByRole('link', { name: conversation.title, exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe(`/chat/${conversation.id}`);
  await menu().click();
  await page.getByRole('menuitem', { name: 'Delete conversation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete this conversation?' });
  await dialog.waitFor();
  await expect
    .poll(() =>
      dialog
        .getByRole('button', { name: 'Keep conversation' })
        .evaluate((element) => element === document.activeElement),
    )
    .toBe(true);
  await dialog.getByRole('button', { name: 'Keep conversation' }).click();
  await expect.poll(() => dialog.count()).toBe(0);
  await expect
    .poll(() => menu().evaluate((element) => element === document.activeElement))
    .toBe(true);
  expect(host.daemon.service.board.get<Conversation>('conversation', conversation.id)).toBeTruthy();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Delete conversation', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  await expect.poll(() => menu().count()).toBe(0);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('navigation', { name: 'Chats', exact: true }).waitFor();
  expect(await menu().count()).toBe(0);
  expect(errors).toEqual([]);
}, 45000);

test('starts a new role conversation after deletion and reuses it from Crew', async () => {
  expect((await host.request('/conversations/scout', 'DELETE')).response.status).toBe(200);
  await page.goto(`${host.daemon.url}/chat/scout`, { waitUntil: 'domcontentloaded' });
  await page.getByText('This conversation does not exist.', { exact: true }).waitFor();
  await page.getByText('New conversation', { exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/chat\/[0-9a-f-]{36}$/);
  const replacement = new URL(page.url()).pathname;
  await page.goto(`${host.daemon.url}/crew`, { waitUntil: 'domcontentloaded' });
  const card = page
    .locator('.crew-card')
    .filter({ has: page.getByRole('heading', { name: 'Scout', exact: true }) });
  await card.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe(replacement);
  const id = new URL(page.url()).pathname.split('/').at(-1)!;
  expect(host.daemon.service.board.get<Conversation>('conversation', id).participants).toEqual([
    'scout',
  ]);
  expect(() => host.daemon.service.board.get('conversation', 'scout')).toThrow('not found');
});

test('keeps mobile conversation actions available and reports a failed deletion without removing the chat', async () => {
  conversation = host.daemon.service.createConversation({
    title: 'Fictional mobile topic',
    participants: ['writer'],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await menu().waitFor();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Delete conversation', exact: true }).click();
  await page.route(`**/api/conversations/${conversation.id}`, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Stop active work first.' }),
    }),
  );
  const dialog = page.getByRole('dialog', { name: 'Delete this conversation?' });
  await dialog.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  await page.getByText('Stop active work first.', { exact: true }).waitFor();
  expect(await dialog.isVisible()).toBe(true);
  expect(host.daemon.service.board.get<Conversation>('conversation', conversation.id)).toBeTruthy();
  await page.unrouteAll({ behavior: 'wait' });
  await dialog.getByRole('button', { name: 'Keep conversation' }).click();
  expect(errors).toEqual([]);
}, 30000);
