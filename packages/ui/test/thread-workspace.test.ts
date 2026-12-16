import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';
import type { Conversation, Role } from '@pitchcrew/core';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let job: string;
let jobWithHistory: string;
let chat: string;
let sibling: string;
const errors: string[] = [];
const posts: string[] = [];
const button = (name: string) => page.getByRole('button', { name, exact: true });
const toggle = () => page.getByRole('switch', { name: 'Thread workspace' });
const visit = async (path: string) => page.goto(host.daemon.url + path);

beforeAll(async () => {
  host = await setup();
  const { service } = host.daemon;
  service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  for (const role of service.board
    .list<Role>('role')
    .filter((r) => ['scout', 'writer'].includes(r.id))) {
    await service.configureRole(role.id, {
      ...role,
      runtime: 'demo',
      model: '',
      reasoning: null,
      enabled: true,
    });
  }
  const makeJob = (company: string, title: string) =>
    service.createCard({
      title,
      company,
      description: 'Design accessible scheduling tools with engineers and researchers.',
      url: 'https://example.com/' + company,
    });
  job = makeJob('Juniper', 'Product Designer').id;
  const card = makeJob('Northwind', 'Design Engineer');
  jobWithHistory = card.id;
  chat = service.createConversation({
    cardId: card.id,
    title: 'Portfolio notes',
    participants: ['scout'],
  }).id;
  sibling = service.createConversation({
    cardId: card.id,
    title: 'Writing samples',
    participants: ['writer'],
  }).id;
  service.addMessage(sibling, 'user', 'writer', 'Which examples should I include?', card.id, null);
  service.addMessage(
    sibling,
    'writer',
    'user',
    'Lead with your accessibility work.',
    card.id,
    null,
  );
  service.addMessage(
    chat,
    'user',
    'scout',
    'How should I prepare for the design review?',
    card.id,
    null,
  );
  service.addMessage(
    chat,
    'scout',
    'user',
    'Start with the scheduling project. Walk through one design decision, the alternatives you explored and how you measured the result.',
    card.id,
    null,
  );
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1380, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(9000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/api\/(conversations|cards|runs)(\/|$)/.test(request.url())
    )
      posts.push(new URL(request.url()).pathname);
  });
}, 90000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
  expect(errors).toEqual([]);
});

test('default off, opt in, reload and return to classic on the same settings route', async () => {
  await visit('/settings');
  await toggle().waitFor();
  expect(await toggle().isChecked()).toBe(false);
  expect(await page.locator('.tw-main').count()).toBe(0);
  await toggle().click();
  await page.waitForFunction(() => document.activeElement?.id === 'thread-workspace');
  await page.locator('.tw-main').waitFor();
  await page.reload();
  await page.locator('.thread-pref-nav').waitFor();
  for (const area of ['Profile', 'Skills', 'Routines', 'Insights', 'General']) {
    await button(area).click();
    const panel = page.locator('[data-area="' + area.toLowerCase() + '"]');
    if (area === 'Profile') await panel.locator('.thread-note-area').waitFor();
    else await panel.getByRole('heading').first().waitFor();
    if (area === 'Skills') {
      const starters = panel.getByRole('region', { name: 'Starter skills' });
      await starters.getByRole('button', { name: /Show all \d+ starter skills/ }).click();
      await button('Import cover-letter').waitFor();
      await button('Show fewer').click();
      const search = page.getByRole('searchbox', { name: 'Search skills' });
      await search.fill('No such starter');
      await starters.getByText('No starter skills match your search.').waitFor();
      await search.fill('cover-letter');
      await button('Import cover-letter').waitFor();
    }
  }
  await toggle().click();
  await page.waitForFunction(() => document.activeElement?.id === 'thread-workspace');
  await page.locator('.tw-main').waitFor({ state: 'detached' });
  await page.reload();
  await toggle().waitFor();
  expect(await toggle().isChecked()).toBe(false);
  expect(await page.locator('.tw-main').count()).toBe(0);
}, 35000);

const enable = async (path: string) => {
  if (page.url() === 'about:blank') await visit('/');
  await page.evaluate(() => localStorage.setItem('pitchcrew-thread-workspace-v1', 'true'));
  await visit(path);
  await page.locator('.tw-main').waitFor();
};

test('a job groups independent threads, supports a fresh draft and searches exact history', async () => {
  await enable('/chat/' + chat);
  await page
    .getByText('How should I prepare for the design review?', { exact: true })
    .first()
    .waitFor();
  expect(await page.locator('.tw-link').filter({ hasText: 'Northwind' }).count()).toBe(1);

  expect(await page.locator('.tw-project .tw-link').count()).toBe(2);
  await button('Thread details').click();
  const details = page.getByRole('complementary', { name: 'Thread details' });
  await details.getByText('Stage').waitFor();
  await details.getByRole('button', { name: 'View posting' }).waitFor();
  await details.getByRole('button', { name: 'View brief options' }).click();
  await page.getByRole('tab', { name: 'Application', selected: true }).waitFor();
  await page
    .locator('.tw-inspector-heading')
    .getByRole('button', { name: 'Shortlist', exact: true })
    .waitFor();
  expect(
    await page.locator('.tw-inspector footer').getByRole('button', { name: 'Shortlist' }).count(),
  ).toBe(0);
  await button('Close job tools').press('Escape');
  await expect
    .poll(() => button('Job tools').evaluate((el) => el === document.activeElement))
    .toBe(true);
  await details.getByText('Stage').waitFor();
  expect(posts).toEqual([]);
  const project = page.getByRole('region', { name: 'Northwind · Design Engineer' });
  await project.getByRole('link', { name: /Writing samples/ }).click();
  await page.getByText('Lead with your accessibility work.', { exact: true }).first().waitFor();
  expect(page.url()).toContain(sibling);
  await button('New thread for Northwind · Design Engineer').click();
  await page.getByRole('region', { name: 'New thread' }).waitFor();
  expect(new URL(page.url()).searchParams.get('job')).toBe(jobWithHistory);
  expect(await page.locator('[contenteditable="true"]:visible').count()).toBe(1);
  await project.getByRole('link', { name: /Portfolio notes/ }).click();
  await expect.poll(() => page.url()).toContain(chat);
  const search = page.getByRole('textbox', { name: 'Search threads' });
  await search.fill('Writing samples');
  await search.press('Enter');
  await expect.poll(() => page.url()).toContain(sibling);
  expect(await page.locator('.tw-row[data-current]').count()).toBe(1);

  // Right enters the job's threads; Left steps back out, then folds the job over its open thread.
  const heading = project.locator('.tw-row .tw-link');
  const fold = project.locator('.tw-fold');
  const isFocused = (target: typeof heading) =>
    target.evaluate((element) => element === document.activeElement);
  await heading.focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.matches('a.tw-child')))
    .toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => isFocused(heading)).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('false');
  expect(await heading.getAttribute('aria-current')).toBe('page');
  // The fold holds at this thread after a reload.
  await page.reload();
  await heading.waitFor();
  expect(await fold.getAttribute('aria-expanded')).toBe('false');
  await heading.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('true');
  expect(page.url()).toContain(sibling);

  // Alt+Up and Alt+Down step between the job's threads and back again.
  const hrefs = await project
    .locator('a.tw-child')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  const last = hrefs.at(-1)?.includes(sibling);
  await page.keyboard.press(last ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
  await expect.poll(() => page.url()).toContain(chat);
  await page.keyboard.press(last ? 'Alt+ArrowDown' : 'Alt+ArrowUp');
  await expect.poll(() => page.url()).toContain(sibling);

  // A job thread's own menu settles or deletes that thread only.
  await project.getByRole('button', { name: 'Actions for Writing samples', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Settle thread' }).waitFor();
  await page.getByRole('menuitem', { name: 'Delete thread' }).waitFor();
  await page.keyboard.press('Escape');

  // A failed message search shows its error for that query only; a new query starts clean.
  const alert = page.locator('.tw-list [role="alert"]');
  await page.route('**/api/conversations/search?*', (route) =>
    route.fulfill({ status: 500, json: { error: 'Search is unavailable' } }),
  );
  try {
    await search.fill('zzq unmatched');
    await alert.waitFor();
  } finally {
    await page.unroute('**/api/conversations/search?*');
  }
  await search.fill('zzq unmatched again');
  await alert.waitFor({ state: 'detached' });
  // Back at the failed query, it is searched again and the answer clears the old error for good.
  const retried = page.waitForResponse(
    (response) =>
      new URL(response.url()).searchParams.get('q') === 'zzq unmatched' && response.ok(),
  );
  await search.fill('zzq unmatched');
  await retried;
  await expect.poll(() => alert.count()).toBe(0);
  // Clearing the search keeps focus in it.
  await button('Clear search').click();
  await expect.poll(() => isFocused(search)).toBe(true);
  expect(await search.inputValue()).toBe('');

  // Enter typed before the message search answers waits, says so, then opens the top match.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/conversations/search?*', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await search.fill('Portfolio notes');
    await search.press('Enter');
    // A lone modifier press keeps the waiting Enter.
    await search.press('Shift');
    await page.locator('.tw-results').getByText('Searching messages…').waitFor();
    expect(page.url()).toContain(sibling);
    answer();
    await expect.poll(() => page.url()).toContain(chat);
  } finally {
    answer();
    await page.unroute('**/api/conversations/search?*');
  }
  expect(await search.inputValue()).toBe('');

  // Moving on before the search answers cancels the waiting Enter.
  let reply = () => {};
  const waiting = new Promise<void>((resolve) => (reply = resolve));
  await page.route('**/api/conversations/search?*', async (route) => {
    await waiting;
    await route.continue();
  });
  try {
    await search.fill('Writing samples');
    await search.press('Enter');
    await page.keyboard.press('ArrowDown');
    reply();
    await page.locator('.tw-results .tw-searching').waitFor({ state: 'detached' });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(page.url()).toContain(chat);
  } finally {
    reply();
    await page.unroute('**/api/conversations/search?*');
  }
  await search.fill('');

  // A fold made on a new draft is let go once the draft is left, so the next draft shows itself.
  const draft = () => button('New thread for Northwind · Design Engineer').click();
  await draft();
  await page.getByRole('region', { name: 'New thread' }).waitFor();
  await fold.click();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('false');
  await heading.click();
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/chat\//);
  await draft();
  await page.getByRole('region', { name: 'New thread' }).waitFor();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('true');

  // A fold made at one thread yields to another after a reload, and folding there works at once.
  await visit('/chat/' + sibling);
  await heading.waitFor();
  await fold.click();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('false');
  await visit('/chat/' + chat);
  await heading.waitFor();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('true');
  await fold.click();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('false');
  await fold.click();
  await expect.poll(() => fold.getAttribute('aria-expanded')).toBe('true');
  expect(posts).toEqual([]);
});

test('Find in messages takes focus from the composer and from its menu, and Escape returns it', async () => {
  await enable('/chat/' + chat);
  const editor = page.locator('.tc-session .chat-rich-input');
  const field = page.locator('.tc-find input');
  const options = button('Conversation options');
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  await editor.fill('An unfinished draft');
  await editor.press('Control+f');
  await expect.poll(focused).toBe('Find in messages');
  await page.keyboard.type('design');
  expect(await field.inputValue()).toBe('design');
  expect(await editor.textContent()).toBe('An unfinished draft');
  await page.keyboard.press('Escape');
  await expect.poll(focused).toBe('Conversation options');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  try {
    await options.click();
    await page.getByRole('menuitem', { name: /Find in messages/ }).click();
    await expect.poll(focused).toBe('Find in messages');
    await page.keyboard.type('scheduling');
    expect(await field.inputValue()).toBe('scheduling');
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });
  } finally {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  expect(await editor.textContent()).toBe('An unfinished draft');
  await editor.fill('');
  expect(posts).toEqual([]);
});

test('an empty job and a new conversation stay local until the first explicit send', async () => {
  await enable('/?job=' + job);
  const editor = page.getByRole('textbox', { name: 'First message' });
  await editor.waitFor();
  const composer = page.getByRole('region', { name: 'Message composer' });
  const frame = () =>
    composer.locator('.tc-prompt').evaluate((form) => {
      const { x, width } = form.getBoundingClientRect();
      const positions = [
        '.chat-add-context',
        '.chat-composer-recipient-name',
        '.chat-composer-mode span',
        '.chat-composer-runtime span',
      ].map((selector) => {
        const control = form.querySelector(selector)!;
        const { x, width } = control.getBoundingClientRect();
        return { x, width };
      });
      return { x, width, positions };
    });
  const before = await frame();
  expect(before.width).toBeGreaterThan(400);
  const picker = composer.getByRole('combobox', { name: 'Lead agent' });
  expect(await picker.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(130);
  await button('View posting').waitFor();
  await button('View brief options').waitFor();
  await button('Ask about fit').click();
  await expect.poll(() => editor.textContent()).toContain('How does this role fit');
  expect(posts).toEqual([]);
  for (const shortcut of ['Alt+ArrowUp', 'Alt+Shift+ArrowDown', 'Control+Shift+j']) {
    await editor.press(shortcut);
    expect(page.url()).toContain(job);
    expect(await editor.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  expect(await page.locator('.tw-queue').count()).toBe(0);
  await editor.fill('Summarize the role.');
  await button('Thread options').click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Role summary');
  await button('Done').click();
  await button('Job tools').click();
  await page.getByRole('tab', { name: 'Posting', selected: true }).waitFor();
  await page.locator('.tw-shortlist').getByRole('button', { name: 'Shortlist' }).waitFor();
  const splitter = page.getByRole('separator', { name: 'Resize job tools' });
  await splitter.press('End');
  const visibleWidth = () =>
    page.locator('.tw-inspector').evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect.poll(visibleWidth).toBe(Number(await splitter.getAttribute('aria-valuemax')));
  await splitter.press('ArrowRight');
  await expect.poll(visibleWidth).toBe(Number(await splitter.getAttribute('aria-valuemax')) - 12);
  await page.getByRole('tab', { name: 'Application' }).click();
  await page.getByRole('tab', { name: 'Activity' }).click();
  await button('Close job tools').click();
  await button('Settings').click();
  await button('Back to threads').click();
  await expect.poll(() => page.url()).toContain(job);
  await editor.waitFor();
  expect(await editor.textContent()).toContain('Summarize the role.');
  expect(posts).toEqual([]);
  const length = await page.evaluate(() => history.length);
  await button('Send first message').click();
  await page.locator('.tc-session').waitFor();
  await expect.poll(() => posts.length).toBe(2);
  await expect.poll(frame).toEqual(before);
  expect(await page.evaluate(() => history.length)).toEqual(length);
  const thread = new URL(page.url()).pathname.split('/').at(-1);
  expect(posts).toEqual(['/api/conversations', '/api/conversations/' + thread + '/messages']);
  expect(await page.locator('.tw-link').filter({ hasText: 'Juniper' }).count()).toBe(1);
  await page
    .getByRole('heading', { name: /Product Designer/ })
    .first()
    .waitFor();
  await page.locator('.tc-session .tw-added').getByText('Added Juniper').waitFor();
  await page
    .locator('.tc-session .chat-message.is-assistant .chat-message-content[aria-busy="false"]')
    .first()
    .waitFor();
  await page
    .locator('.tw-shelf[data-shelf="Active"] .tw-row[data-current] .tw-status time')
    .waitFor();
  await button('Queue drawer').click();
  const drawer = page.getByRole('region', { name: 'Job queue drawer' });
  await drawer.waitFor();
  await drawer.getByRole('button', { name: /Add action for Juniper/ }).click();
  const action = page.getByRole('dialog', { name: 'Add queued action' });
  await action
    .getByText(/Juniper/)
    .first()
    .waitFor();
  await action.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => posts.length).toBe(2);
  await button('Close queue').press('Escape');
  const queueDrawerFocused = () =>
    button('Queue drawer').evaluate((el) => el === document.activeElement);
  // Restoring the opener waits until the drawer unmounts. A busy runner can miss a 1s poll.
  await expect.poll(queueDrawerFocused, { timeout: 5000 }).toBe(true);
  await button('Queue drawer').press('Enter');
  await button('Close queue').click();
  await expect.poll(queueDrawerFocused, { timeout: 5000 }).toBe(true);
}, 45000);

test('job tools and the mobile drawer fit the viewport and preserve the job location', async () => {
  const initial = posts.length;
  await page.setViewportSize({ width: 360, height: 740 });
  await enable('/?job=' + jobWithHistory);
  await page.waitForURL('**/chat/*');
  await page.locator('.tw-title .tw-scope').filter({ hasText: 'Northwind' }).waitFor();
  await button('Show sidebar').click();
  await page.locator('.tw-link').filter({ hasText: 'Northwind' }).first().waitFor();
  await button('Hide sidebar').click();
  await button('Conversation options').click();
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await item('Queue drawer').waitFor();
  await item('Thread details').click();
  await page.locator('.tw-details').getByText('Stage').waitFor();
  await page.locator('.tw-details').getByText('New lead').waitFor();
  expect(await page.locator('.tc-timeline').getByText('New lead').count()).toBe(0);
  await button('Conversation options').click();
  await item('Hide thread details').click();
  await button('Job tools').click();
  await button('Close job tools').waitFor();
  expect(await button('Conversation options').isVisible()).toBe(false);
  expect(
    await page.locator('.tw-inspector').evaluate((el) => el.getBoundingClientRect().width),
  ).toBeLessThanOrEqual(360);
  await button('Close job tools').click();
  await expect
    .poll(() => button('Job tools').evaluate((el) => el === document.activeElement))
    .toBe(true);
  await page.locator('.tc-session').waitFor();
  expect(new URL(page.url()).pathname).toMatch(/^\/chat\//);
  expect(posts).toHaveLength(initial);
}, 30000);

test('a successful create survives failed refresh and exposes the failed first message for retry', async () => {
  await page.setViewportSize({ width: 1250, height: 820 });
  await enable('/?draft=true&agent=writer');
  const editor = page.getByRole('textbox', { name: 'First message' });
  await editor.fill('Keep this unsent message');
  const baseline = posts.length;
  await page.route('**/api/snapshot**', (route) => route.abort('failed'));
  await page.route('**/api/conversations/*/messages', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { error: 'Agent unavailable' } })
      : route.continue(),
  );
  try {
    await button('Send first message').click();
    await page.locator('.tc-session').waitFor();
    await page
      .locator('.tc-session .chat-rich-input')
      .getByText('Keep this unsent message', { exact: true })
      .first()
      .waitFor();
    expect(posts.slice(baseline)).toEqual([
      '/api/conversations',
      expect.stringMatching(/^\/api\/conversations\/.+\/messages$/),
    ]);
  } finally {
    await page.unroute('**/api/snapshot**');
    await page.unroute('**/api/conversations/*/messages');
  }
}, 30000);
test('settings shortcuts ignore the hidden search list, and a sidebar drag saves only on release', async () => {
  await enable('/settings');
  const group = page.getByRole('switch', { name: 'Group working threads' });
  await group.waitFor();
  expect(await group.isChecked()).toBe(true);
  await group.click();
  await page.reload();
  await group.waitFor();
  expect(await group.isChecked()).toBe(false);
  await page.keyboard.press('Control+j');
  await page.waitForURL('**/queue');
  await button('Settings').click();
  await group.waitFor();
  await page.keyboard.press('Control+k');
  const commands = page.getByRole('dialog', { name: 'Thread commands' });
  await commands.getByRole('combobox').fill('Group working threads');
  await commands.getByRole('option', { name: /Group working threads/ }).click();
  await page.waitForURL('**/settings*#working-shelf');
  await page.keyboard.press('Control+n');
  await page.getByRole('textbox', { name: 'First message' }).waitFor();
  const grip = page.getByRole('separator', { name: 'Resize sidebar' });
  const rect = await grip.boundingBox();
  expect(rect).not.toBeNull();
  const key = 'pitchcrew-thread-sidebar-width-v1';
  const read = () => page.evaluate((id) => localStorage.getItem(id), key);
  const before = await read();
  await page.mouse.move(rect!.x + rect!.width / 2, rect!.y + 30);
  await page.mouse.down();
  await page.mouse.move(rect!.x + rect!.width / 2 + 30, rect!.y + 30, { steps: 4 });
  expect(await read()).toBe(before);
  await page.mouse.up();
  await expect.poll(read).toBe('286');
  await grip.press('ArrowLeft');
  await expect.poll(read).toBe('274');
  await page.reload();
  await grip.waitFor();
  expect(await grip.getAttribute('aria-valuenow')).toBe('274');
}, 30000);

test('View status keeps the outcome choices with Activity on desktop and mobile', async () => {
  const { service } = host.daemon;
  const job = service.createCard({
    title: 'Content designer',
    company: 'Evergreen',
    url: 'https://example.com/evergreen',
    description: 'Design clear explanations for educators.',
  });
  service.board.record('card', { ...job, state: 'submitted' }, 'user', 'Fictional submission');
  const initial = posts.length;
  await enable('/?job=' + job.id);
  await button('View status').click();
  await page.getByRole('tab', { name: 'Activity', selected: true }).waitFor();
  const choices = page.getByRole('group', { name: 'Record outcome' });
  await choices.getByRole('button', { name: 'Screening' }).waitFor();
  const size = page.viewportSize()!;
  try {
    await page.setViewportSize({ width: 360, height: 780 });
    await button('Record outcome').click();
    const interview = page.getByRole('menuitem', { name: 'Interviewing', exact: true });
    await interview.waitFor();
    expect(posts).toHaveLength(initial);
    await interview.click();
    await expect.poll(() => posts.slice(initial)).toEqual(['/api/cards/' + job.id + '/move']);
    await expect
      .poll(() => service.board.get<typeof job>('card', job.id).state)
      .toBe('interviewing');
  } finally {
    await page.setViewportSize(size);
  }
}, 30000);

test('a suggested next step starts work without a message and hides just the source after reload', async () => {
  const { service } = host.daemon;
  const project = page.getByRole('region', { name: 'Northwind · Design Engineer' });
  await enable('/chat/' + chat);
  await button('New thread for Northwind · Design Engineer').click();
  const input = page.locator('.tw-draft [contenteditable="true"]:visible');
  await input.fill('Review the role for me');
  await input.press('Enter');
  await page.waitForURL('**/chat/*');
  const previous = new URL(page.url()).pathname.split('/').at(-1)!;
  const offer = page.getByRole('region', { name: 'Suggested next step' });
  await offer.getByText('Choose examples for the application').waitFor();
  await offer.getByText(/Starts work in a new thread/).waitFor();
  expect(service.board.get<Conversation>('conversation', previous).archived).toBe(false);
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/conversations'))
      calls.push(new URL(r.url()).pathname);
  });
  await offer.getByRole('button', { name: 'Create next step' }).click();
  const next = page.getByRole('heading', { name: /Choose examples for the application/ });
  await next.waitFor();
  await page.reload();
  await next.waitFor();
  await page
    .locator('.tc-timeline')
    .getByText(/We discussed the Design Engineer role/)
    .first()
    .waitFor();
  await page
    .locator('.tc-timeline')
    .getByText('Next step: “Choose examples for the application”')
    .first()
    .waitFor();
  expect(calls).toEqual(['/api/conversations/' + previous + '/next-step']);
  expect(await project.getByRole('link', { name: /Review the role for me/ }).isVisible()).toBe(
    false,
  );
  for (const title of ['Portfolio notes', 'Writing samples', 'Choose examples for the application'])
    await project.getByRole('link', { name: new RegExp(title) }).waitFor();
  await project.getByText('Settled (1)').click();
  await project.getByRole('link', { name: /Review the role for me/ }).click();
  await expect.poll(() => page.url()).toContain(previous);
  await page
    .locator('.tc-timeline')
    .getByText('Review the role for me', { exact: true })
    .first()
    .waitFor();
  expect(await button('Create next step').count()).toBe(0);
}, 30000);

test('long threads load earlier turns inline, preserve scroll position, and recover from errors', async () => {
  const { service } = host.daemon;
  const longThread = service.createConversation({
    title: 'Long history check',
    participants: ['scout'],
  }).id;
  for (let index = 1; index <= 65; index += 1) {
    service.addMessage(
      longThread,
      index % 2 ? 'user' : 'scout',
      index % 2 ? 'scout' : 'user',
      `Fictional long message #${index}`,
      null,
      null,
    );
  }
  await enable('/chat/' + longThread);
  await page
    .locator('.tc-timeline')
    .getByText('Fictional long message #65', { exact: true })
    .waitFor();
  expect(await page.getByRole('button', { name: 'Older', exact: true }).count()).toBe(0);
  expect(await page.getByRole('button', { name: 'Latest', exact: true }).count()).toBe(0);
  expect(
    await page
      .locator('.tc-timeline')
      .getByText('Fictional long message #1', { exact: true })
      .count(),
  ).toBe(0);

  await page.locator('.tc-session .chat-rich-input').press('Control+f');
  await page.getByRole('textbox', { name: 'Find in loaded messages' }).waitFor();
  await page.keyboard.press('Escape');

  const viewport = page.locator('.tc-history [data-slot="message-scroller-viewport"]');
  await viewport.evaluate((el) => {
    el.scrollTop = 0;
  });
  const loadButton = button('Load earlier turns');
  await loadButton.waitFor();
  const anchor = page
    .locator('.tc-timeline')
    .getByText('Fictional long message #16', { exact: true });
  await anchor.waitFor();
  // Every row from the top of the scroller through the anchor has to leave its 10rem
  // placeholder first. One collapsing later shifts the anchor by about 92px.
  await expect
    .poll(
      async () =>
        anchor.evaluate((el) => {
          const row = el.closest<HTMLElement>('[data-slot="message-scroller-item"]');
          if (!row) return true;
          const placeholder = 10 * parseFloat(getComputedStyle(document.documentElement).fontSize);
          const pending = (node: Element) =>
            node instanceof HTMLElement &&
            node.getAttribute('data-slot') === 'message-scroller-item' &&
            Math.abs(node.getBoundingClientRect().height - placeholder) <= 2;
          for (let node: Element | null = row; node; node = node.previousElementSibling)
            if (pending(node)) return true;
          return false;
        }),
      { timeout: 5000 },
    )
    .toBe(false);
  const topBefore = await anchor.evaluate((el) => el.getBoundingClientRect().top);

  // First attempt fails: shows an alert and allows retry without losing the divider.
  await page.route('**/api/conversations/' + longThread + '/history?anchor=*', (route) =>
    route.fulfill({ status: 500, json: { error: 'Temporary failure' } }),
  );
  try {
    await loadButton.click();
    await page
      .locator('.tc-divider [role="alert"]')
      .getByText('Could not load earlier turns. Try again.')
      .waitFor();
  } finally {
    await page.unroute('**/api/conversations/' + longThread + '/history?anchor=*');
  }

  await loadButton.click();
  await page
    .locator('.tc-timeline')
    .getByText('Fictional long message #1', { exact: true })
    .waitFor();
  await loadButton.waitFor({ state: 'detached' });
  const drift = () =>
    anchor.evaluate(
      (el, before: number) => Math.abs(el.getBoundingClientRect().top - before),
      topBefore,
    );
  // Prepended rows restore the anchor on a later frame, once their real height is known.
  await expect.poll(drift, { timeout: 5000 }).toBeLessThan(2);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
  expect(await drift()).toBeLessThan(2);
  const firstHeight = await page
    .locator('.tc-timeline [data-slot="message-scroller-item"]')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(firstHeight).toBeLessThan(150);

  await page.locator('.tc-session .chat-rich-input').press('Control+f');
  await page.getByRole('textbox', { name: 'Find in messages' }).waitFor();
  await page.keyboard.press('Escape');
}, 45000);
