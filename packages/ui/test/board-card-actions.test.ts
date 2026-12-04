import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { deleteJob } from '../../board/src/index.ts';
import type { Card, Run, UserInputRequest } from '@pitchcrew/core';
import { cleanup, setup, confirmFixtureApplication } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let card: Card;
let next: Card;
const errors: string[] = [];
const menuName = () => `Actions for ${card.title} at ${card.company}`;
const menu = () => page.getByRole('button', { name: menuName(), exact: true });
const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));

beforeAll(async () => {
  host = await setup();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
}, 60000);

beforeEach(async () => {
  await page.unrouteAll({ behavior: 'wait' });
  for (const kind of ['dropdown', 'context'])
    host.daemon.service.controllers.delete(`fixture-busy-${kind}`);
  for (const run of host.daemon.service.board.list<Run>('run'))
    if (run.status === 'running')
      host.daemon.service.board.record(
        'run',
        { ...run, status: 'cancelled' },
        'system',
        'Fixture cleanup',
      );
  for (const job of host.daemon.service.board.list<Card>('card'))
    deleteJob(host.daemon.service.board, job.id, 'user', 'Fixture cleanup');
  card = host.daemon.service.createCard({
    company: 'Fictional Studio',
    title: 'Engineer',
    url: 'https://example.com/fictional-job',
  });
  next = host.daemon.service.createCard({ company: 'Next Studio', title: 'Designer' });
  await page.goto(`${host.daemon.url}/pipeline`, { waitUntil: 'domcontentloaded' });
  await page.locator('.job-actions-trigger').first().waitFor({ timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
  await menu().waitFor();
  await page.evaluate(() => document.fonts.ready);
}, 30000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('the menu button follows card hover and opening it does not open details or drag', async () => {
  const job = page.locator(`#board-job-${card.id}`);
  const rects = () =>
    job.evaluate((element) => ({
      card: element.querySelector(':is(.job-card, .clay-job-card)')!.getBoundingClientRect().y,
      icon: element.querySelector('.job-actions-trigger')!.getBoundingClientRect().y,
    }));
  const opacity = () => menu().evaluate((element) => getComputedStyle(element).opacity);
  await page.mouse.move(10, 10);
  const before = await rects();
  await expect.poll(opacity).toBe('0');
  await job.locator(':is(.job-card, .clay-job-card)').hover();
  // The clay card lifts slightly while its menu button appears in place.
  await expect.poll(async () => (await rects()).card - before.card).toBeCloseTo(-1, 1);
  await expect.poll(opacity).toBe('1');
  expect((await rects()).icon).toBeCloseTo(before.icon, 1);
  await menu().click();
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor();
  expect(await page.getByRole('dialog').count()).toBe(0);
  expect(await page.locator('[data-dragging]').count()).toBe(0);
  await page.keyboard.press('Escape');
  await expect.poll(focusedLabel).toBe(menuName());
});

test('right-click opens actions at the pointer, supports copying and dismisses back to the card', async () => {
  const body = page.locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`);
  await body.click({ button: 'right', position: { x: 50, y: 40 } });
  const popup = page.locator('[data-slot="context-menu-content"]');
  await popup.waitFor();
  expect(await page.getByRole('dialog').count()).toBe(0);
  expect(await page.locator('[data-dragging]').count()).toBe(0);
  const box = (await popup.boundingBox())!;
  expect(box.width).toBeGreaterThan(200);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  await page.keyboard.press('Escape');
  await expect.poll(focusedLabel).toBe(`Open ${card.title} at ${card.company}`);
  await body.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy job posting link', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(card.url);
  await body.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open details', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Job details', exact: true });
  await details.locator('.job-summary').waitFor();
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
});

test('right-click status submenu moves jobs and reopens closed jobs with board focus restoration', async () => {
  const body = () => page.locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`);
  await body().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Changes requested', exact: true }).press('Enter');
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('changes_requested');
  await expect.poll(focusedLabel).toBe(menuName());
  await body().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mark withdrawn', exact: true }).click();
  await expect.poll(() => menu().count()).toBe(0);
  await page.getByRole('button', { name: /^Closed/ }).click();
  await body().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'New lead', exact: true }).press('Enter');
  await expect.poll(() => host.daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
  const closed = page.getByRole('button', { name: /^Closed/ });
  await expect
    .poll(() => closed.evaluate((element) => element === document.activeElement))
    .toBe(true);
  expect(await closed.getAttribute('aria-pressed')).toBe('true');
  await page.locator('[data-slot="context-menu-content"]').waitFor({ state: 'detached' });
});

test.each(['Open', 'Closed'])(
  '%s job context menu stays usable after the keyboard shortcut is released',
  async (view) => {
    if (view === 'Closed') {
      for (const job of [card, next])
        host.daemon.service.board.record(
          'card',
          { ...job, state: 'withdrawn' },
          'user',
          'Fixture closed job',
        );
      await page.getByRole('button', { name: /^Closed 2/ }).click();
    }
    for (const [job, key] of [
      [card, 'Shift+F10'],
      [next, 'ContextMenu'],
    ] as const) {
      const label = `Open ${job.title} at ${job.company}`;
      await page.getByRole('button', { name: label, exact: true }).focus();
      // Windows can dispatch its native contextmenu on keyup after the card menu has opened.
      await page.keyboard.press(key, { delay: 100 });
      const popup = page.getByRole('menu', { name: 'Job actions', exact: true });
      await expect.poll(() => popup.count()).toBe(1);
      expect(await page.getByRole('menu').count()).toBe(1);
      expect(await popup.getByRole('menuitem', { name: 'Copy job posting link' }).isEnabled()).toBe(
        !!job.url,
      );
      await expect
        .poll(() => popup.evaluate((el) => el.contains(document.activeElement)))
        .toBe(true);
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => popup.locator('[role="menuitem"]:focus').count()).toBe(1);
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'detached' });
      await expect.poll(focusedLabel).toBe(label);
    }
  },
);

test('shared dropdowns follow their job and leave the board background to workspace actions', async () => {
  for (const job of [next, card]) {
    const label = `Actions for ${job.title} at ${job.company}`;
    await page.getByRole('button', { name: label, exact: true }).press('Enter');
    const popup = page.locator('[data-slot="dropdown-menu-content"]');
    await popup.waitFor();
    expect(await popup.getByRole('menuitem', { name: 'Copy job posting link' }).isEnabled()).toBe(
      !!job.url,
    );
    await page.keyboard.press('Escape');
    await expect.poll(focusedLabel).toBe(label);
  }
  await page.locator('.clay-column-empty').first().click({ button: 'right' });
  await page.getByRole('menu', { name: 'Workspace actions' }).waitFor();
  expect(await page.getByRole('menu', { name: 'Job actions' }).count()).toBe(0);
  await page.keyboard.press('Escape');
});

test('copying a posting link and recording withdrawal preserve the current view and restore focus', async () => {
  await menu().click();
  await page.getByRole('menuitem', { name: 'Copy job posting link', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(card.url);
  await menu().click();
  await page.getByRole('menuitem', { name: 'Mark withdrawn', exact: true }).click();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('withdrawn');
  await expect.poll(() => menu().count()).toBe(0);
  expect(await page.getByRole('button', { name: /^Open \d/ }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  await expect.poll(focusedLabel).toBe(`Actions for ${next.title} at ${next.company}`);
  expect(
    host.daemon.service.board.list<Run>('run').filter((run) => run.cardId === card.id),
  ).toEqual([]);
});

test('a snapshot that moves the card closes its open menu', async () => {
  const job = page.locator(`#board-job-${card.id} .clay-job-card`);
  await job.click({ button: 'right' });
  const popup = page.locator('[data-slot="context-menu-content"]');
  await popup.waitFor();
  host.daemon.service.board.record(
    'card',
    { ...card, state: 'shortlisted' },
    'system',
    'Fixture move',
  );
  await page.locator(`#stage-shortlisted #board-job-${card.id}`).waitFor();
  await popup.waitFor({ state: 'detached' });
  await menu().click();
  await page.getByRole('menuitem', { name: 'Draft application', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await expect.poll(focusedLabel).toBe(menuName());
});

// CPU throttling and two delayed saves need their own bounded CI budget.
test('keyboard moves reach individual grouped statuses and reopen jobs without changing views', async ({
  onTestFinished,
}) => {
  const cdp = await page.context().newCDPSession(page);
  onTestFinished(async () => {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  });
  // Exercise the submenu/board focus handoff under slower CI rendering.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.route(
    `**/api/cards/${card.id}/status`,
    async (route) => {
      const response = await route.fetch();
      // Persistence can precede the response and the renderer's authoritative reload.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Changes requested', exact: true }).press('Enter');
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('changes_requested');
  // Focus returns after the action reload settles and re-enables the rendered trigger.
  await page.locator(`#board-job-${card.id} .job-actions-trigger:enabled`).waitFor();
  await expect.poll(focusedLabel).toBe(menuName());
  await menu().click();
  await page.getByRole('menuitem', { name: 'Mark withdrawn', exact: true }).click();
  await expect.poll(() => menu().count()).toBe(0);
  await page.getByRole('button', { name: /^Closed/ }).click();
  await page.route(
    `**/api/cards/${card.id}/status`,
    async (route) => {
      const response = await route.fetch();
      // Reopening removes the card optimistically, before the action can restore focus.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'New lead', exact: true }).press('Enter');
  await expect.poll(() => host.daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
  await expect.poll(() => menu().count()).toBe(0);
  const closed = page.getByRole('button', { name: /^Closed/ });
  expect(await closed.getAttribute('aria-pressed')).toBe('true');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  // Optimistic removal and popup exit can both finish before the response/reload.
  await page.getByText('Moved to New lead', { exact: true }).waitFor();
  await expect
    .poll(() => closed.evaluate((element) => element === document.activeElement))
    .toBe(true);
}, 30000);

test.each(['dropdown', 'context'])(
  'deletion requires confirmation, keeps cancellation harmless and restores focus after removal (%s)',
  async (kind) => {
    if (kind === 'context')
      await page
        .locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`)
        .click({ button: 'right' });
    else await menu().click();
    await page.getByRole('menuitem', { name: 'Delete job…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this job?' });
    await dialog.waitFor();
    const keep = dialog.getByRole('button', { name: 'Keep job', exact: true });
    await expect
      .poll(() => keep.evaluate((element) => element === document.activeElement))
      .toBe(true);
    await keep.click();
    expect(host.daemon.service.board.get<Card>('card', card.id)).toMatchObject({ id: card.id });
    await expect.poll(focusedLabel).toBe(menuName());
    if (kind === 'context')
      await page
        .locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`)
        .click({ button: 'right' });
    else await menu().click();
    await page.getByRole('menuitem', { name: 'Delete job…', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete job', exact: true }).click();
    await expect
      .poll(() => host.daemon.service.board.list<Card>('card').some((job) => job.id === card.id))
      .toBe(false);
    await expect.poll(() => menu().count()).toBe(0);
    await expect.poll(focusedLabel).toBe(`Actions for ${next.title} at ${next.company}`);
    expect(host.daemon.service.board.history(card.id)[0].data).toMatchObject({
      deletedAt: expect.any(String),
    });
  },
);

test('a pending status save shows a loader, then restores the original card and focus on failure', async ({
  onTestFinished,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  onTestFinished(() => release());
  await page.route(`**/api/cards/${card.id}/status`, async (route) => {
    await gate;
    await route.fulfill({ status: 400, json: { error: 'Fictional save failed.' } });
  });
  await menu().click();
  await page.getByRole('menuitem', { name: 'Shortlist', exact: true }).click();
  const job = page.locator(`#board-job-${card.id}`);
  await job.getByRole('status').getByText('Moving to Shortlisted…', { exact: true }).waitFor();
  expect(await job.locator('.clay-job-spinner').count()).toBe(1);
  expect(host.daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
  release();
  await page.getByText('Fictional save failed.', { exact: true }).waitFor();
  await expect.poll(() => job.getByRole('status').count()).toBe(0);
  expect(host.daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
  await expect.poll(focusedLabel).toBe(menuName());
  expect(await page.locator(`#board-job-${card.id}`).getAttribute('data-card-state')).toBe('lead');
});

test('a crew action held on one job leaves its other actions and every other job available', async ({
  onTestFinished,
}) => {
  await host.daemon.service.saveProfile(
    'experience.md',
    '# Experience\n\nBuilt fictional React interfaces.',
  );
  for (const job of [card, next]) await confirmFixtureApplication(host.request, job.id);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finished = false;
  onTestFinished(() => {
    finished = true;
    release();
  });
  await page.route('**/api/queue/actions', async (route) => {
    if (route.request().postDataJSON()?.cardId !== card.id) return route.continue();
    await gate;
    if (finished) return route.abort().catch(() => {});
    await route.fulfill({ status: 409, json: { error: 'Fictional startup failed' } });
  });
  await page.reload();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Evaluate fit', exact: true }).click();
  const job = page.locator(`#board-job-${card.id}`);
  const starting = job.getByRole('status').getByText('Starting agent…', { exact: true });
  await starting.waitFor();
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  // The held job keeps its other actions.
  await menu().click();
  for (const name of ['Shortlist', 'Mark withdrawn', 'Delete job…', 'Move to…'])
    expect(
      await page.getByRole('menuitem', { name, exact: true }).getAttribute('aria-disabled'),
    ).not.toBe('true');
  await page.keyboard.press('Escape');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  // Another job keeps its menu, crew action and drag, and its own action completes meanwhile.
  expect(await page.locator(`#board-job-${next.id}`).getAttribute('data-movable')).toBe('true');
  await page
    .getByRole('button', { name: `Actions for ${next.title} at ${next.company}`, exact: true })
    .click();
  const evaluate = page.getByRole('menuitem', { name: 'Evaluate fit', exact: true });
  expect(await evaluate.getAttribute('aria-disabled')).not.toBe('true');
  await evaluate.click();
  await expect.poll(() => host.daemon.service.board.get<Card>('card', next.id).fit).not.toBeNull();
  expect(await starting.isVisible()).toBe(true);
  release();
  await page.getByText('Fictional startup failed', { exact: true }).waitFor();
  await expect.poll(() => job.getByRole('status').count()).toBe(0);
});

test('a crew press on a job that waits on the user still shows its progress on the card', async ({
  onTestFinished,
}) => {
  await host.daemon.service.saveProfile(
    'experience.md',
    '# Experience\n\nBuilt fictional React interfaces.',
  );
  await confirmFixtureApplication(host.request, card.id);
  const question: UserInputRequest = {
    id: `asks-${card.id}`,
    roleId: 'scout',
    runId: 'asks-run',
    cardId: card.id,
    threadId: 'asks-thread',
    sourceThreadId: 'asks-thread',
    messageId: 'asks-message',
    status: 'pending',
    question: 'Which fictional location would you prefer?',
    options: [],
    reason: '',
    continuationNotes: '',
    multiSelect: false,
    createdAt: new Date().toISOString(),
  };
  host.daemon.service.board.record('user_input', question, 'scout', 'Fictional question');
  onTestFinished(() => {
    host.daemon.service.board.record(
      'user_input',
      { ...question, status: 'cancelled' },
      'scout',
      'Fixture cleanup',
    );
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finished = false;
  onTestFinished(() => {
    finished = true;
    release();
  });
  await page.route('**/api/queue/actions', async (route) => {
    await gate;
    if (finished) return route.abort().catch(() => {});
    await route.fulfill({ status: 409, json: { error: 'Fictional startup failed' } });
  });
  await page.reload();
  const job = page.locator(`#board-job-${card.id}`);
  await job.locator('.clay-job-card[data-asks]').waitFor();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Evaluate fit', exact: true }).click();
  // The menu closed on press; the card's line is the only place the press can show.
  await job.getByRole('status').getByText('Starting agent…', { exact: true }).waitFor();
  release();
  await page.getByText('Fictional startup failed', { exact: true }).waitFor();
  await expect.poll(() => job.getByRole('status').count()).toBe(0);
  expect(await job.locator('.clay-job-card[data-asks]').count()).toBe(1);
});

test('a board card that skips unrelated updates still follows its own crew run to the result', async () => {
  await host.daemon.service.saveProfile(
    'experience.md',
    '# Experience\n\nBuilt fictional React interfaces.',
  );
  await confirmFixtureApplication(host.request, card.id);
  await page.reload();
  const job = page.locator(`#board-job-${card.id}`);
  await menu().click();
  await page.getByRole('menuitem', { name: 'Evaluate fit', exact: true }).click();
  await expect.poll(() => host.daemon.service.board.get<Card>('card', card.id).fit).not.toBeNull();
  const fit = String(host.daemon.service.board.get<Card>('card', card.id).fit);
  // Chat frames and refreshes keep arriving while it runs; the card shows its own outcome.
  await expect.poll(() => job.locator('.clay-job-card-fit').textContent()).toContain(fit);
  await expect.poll(() => job.getByRole('status').count()).toBe(0);
  await expect.poll(() => job.getAttribute('data-movable')).toBe('true');
  expect(await job.locator('.clay-job-card[data-working]').count()).toBe(0);
  expect(await page.locator(`#board-job-${next.id} .clay-job-card-fit`).textContent()).toBe(
    'Not scored',
  );
});

test('overlapping keyboard moves keep their own previews and restore focus once, after both', async ({
  onTestFinished,
}) => {
  const gates = new Map<string, () => void>();
  const held = new Map<string, Promise<void>>();
  for (const job of [card, next])
    held.set(job.id, new Promise<void>((resolve) => gates.set(job.id, resolve)));
  let finished = false;
  onTestFinished(() => {
    finished = true;
    for (const release of gates.values()) release();
  });
  for (const job of [card, next])
    await page.route(`**/api/cards/${job.id}/status`, async (route) => {
      await held.get(job.id);
      if (finished) return route.abort().catch(() => {});
      await route.continue();
    });
  const nextMenu = `Actions for ${next.title} at ${next.company}`;
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Changes requested', exact: true }).press('Enter');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: nextMenu, exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Shortlist', exact: true }).press('Enter');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  const shown = (id: string) => page.locator(`#board-job-${id}`).getAttribute('data-card-state');
  await expect.poll(() => shown(card.id)).toBe('changes_requested');
  await expect.poll(() => shown(next.id)).toBe('shortlisted');
  // Count focus restorations from here on.
  await page.evaluate(() => {
    const record = window as unknown as { restored: string[] };
    record.restored = [];
    document.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      if (target.matches('.job-actions-trigger'))
        record.restored.push(target.getAttribute('aria-label') ?? '');
    });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const restored = () =>
    page.evaluate(() => (window as unknown as { restored: string[] }).restored);
  // The later move settles first: the earlier one keeps its preview and focus waits for it.
  gates.get(next.id)!();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', next.id).state)
    .toBe('shortlisted');
  await page.getByText('Moved to Shortlisted', { exact: true }).waitFor();
  expect(await shown(card.id)).toBe('changes_requested');
  expect(host.daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
  expect(await restored()).toEqual([]);
  gates.get(card.id)!();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('changes_requested');
  await expect.poll(restored).toEqual([nextMenu]);
  await page.getByText('Moved to Changes requested', { exact: true }).waitFor();
  expect(await restored()).toEqual([nextMenu]);
  expect(await shown(next.id)).toBe('shortlisted');
});

/** Holds each status save on this job in arrival order; returns one release per held request. */
const holdStatusSaves = async (onTestFinished: (fn: () => void) => void, ids: string[]) => {
  const releases: (() => void)[] = [];
  let finished = false;
  onTestFinished(() => {
    finished = true;
    for (const release of releases) release();
  });
  for (const id of ids)
    await page.route(`**/api/cards/${id}/status`, async (route) => {
      await new Promise<void>((resolve) => releases.push(resolve));
      if (finished) return route.abort().catch(() => {});
      await route.continue();
    });
  return releases;
};

const recordFocus = async () => {
  await page.evaluate(() => {
    const record = window as unknown as { restored: string[] };
    record.restored = [];
    document.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      if (target.matches('.job-actions-trigger'))
        record.restored.push(target.getAttribute('aria-label') ?? '');
    });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  return () => page.evaluate(() => (window as unknown as { restored: string[] }).restored);
};

test('two moves of one job restore focus only after both settle, whichever finishes first', async ({
  onTestFinished,
}) => {
  const releases = await holdStatusSaves(onTestFinished, [card.id]);
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Shortlist', exact: true }).press('Enter');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  await expect.poll(() => releases.length).toBe(1);
  await menu().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Changes requested', exact: true }).press('Enter');
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  await expect.poll(() => releases.length).toBe(2);
  const restored = await recordFocus();
  // The later move settles first; the earlier one is still in flight, so focus waits.
  releases[1]!();
  await page.getByText('Moved to Changes requested', { exact: true }).waitFor();
  expect(await restored()).toEqual([]);
  releases[0]!();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('shortlisted');
  await expect.poll(restored).toEqual([menuName()]);
});

test('overlapping moves into one column reveal the page of the job moved last', async ({
  onTestFinished,
}) => {
  const board = host.daemon.service.board;
  board.record('card', { ...card, fit: 10 }, 'system', 'Fixture score');
  const high = board.get<Card>('card', next.id);
  board.record('card', { ...high, state: 'shortlisted', fit: 100 }, 'system', 'Fixture score');
  const lowJob = host.daemon.service.createCard({ company: 'Low Studio', title: 'Analyst' });
  board.record('card', { ...lowJob, state: 'shortlisted', fit: -1 }, 'system', 'Fixture score');
  for (let i = 0; i < 22; i++) {
    const job = host.daemon.service.createCard({ company: `Page Studio ${i}`, title: 'Engineer' });
    board.record('card', { ...job, fit: i }, 'system', 'Fixture score');
  }
  await page.reload();
  const leads = page.getByRole('region', { name: /^Leads, (?:\d+ of )?\d+$/ });
  await leads.getByText('1–20 of 23', { exact: true }).waitFor();
  const releases = await holdStatusSaves(onTestFinished, [lowJob.id, next.id]);
  const toLeads = async (job: Card) => {
    await page.getByRole('button', { name: `Actions for ${job.title} at ${job.company}` }).click();
    await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
    await page.getByRole('menuitem', { name: 'New lead', exact: true }).press('Enter');
    await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: 'detached' });
  };
  // The low-fit job lands on the second Leads page, the high-fit job on the first.
  await toLeads(lowJob);
  await expect.poll(() => releases.length).toBe(1);
  await toLeads(next);
  await expect.poll(() => releases.length).toBe(2);
  const highMenu = `Actions for ${next.title} at ${next.company}`;
  releases[1]!();
  await expect.poll(() => board.get<Card>('card', next.id).state).toBe('lead');
  releases[0]!();
  await expect.poll(() => board.get<Card>('card', lowJob.id).state).toBe('lead');
  await expect.poll(focusedLabel).toBe(highMenu);
  await leads.getByText('1–20 of 25', { exact: true }).waitFor();
  expect(await leads.locator(`#board-job-${next.id}`).count()).toBe(1);
  expect(errors).toEqual([]);
}, 30000);

test('deleting the last job closes confirmation and focuses the empty board’s Add job action', async () => {
  deleteJob(host.daemon.service.board, next.id, 'user', 'Remove extra fixture');
  await page.reload();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Delete job…', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete job', exact: true }).click();
  await page.getByRole('heading', { name: 'Start with a job post', exact: true }).waitFor();
  const add = page.getByRole('button', { name: 'Add job', exact: true });
  await expect.poll(() => add.evaluate((element) => element === document.activeElement)).toBe(true);
  await expect
    .poll(() => page.getByRole('dialog', { name: 'Delete this job?', exact: true }).count())
    .toBe(0);
});

test.each(['dropdown', 'context'])(
  'attached chat work disables mutations but leaves the menu and cancellation available (%s)',
  async (kind) => {
    const controller = new AbortController();
    // A cancelled run stays cancelled, so each case starts its own.
    const id = `fixture-busy-${kind}`;
    host.daemon.service.controllers.set(id, controller);
    host.daemon.service.board.record(
      'run',
      {
        id,
        cardId: card.id,
        roleId: 'scout',
        status: 'running',
        mode: 'chat',
        runtime: 'demo',
        message: 'Fictional active work',
        startedAt: new Date().toISOString(),
        finishedAt: null,
      } satisfies Run,
      'scout',
      'Fixture active chat',
    );
    await page.reload();
    if (kind === 'context')
      await page
        .locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`)
        .click({ button: 'right' });
    else await menu().click();
    for (const name of ['Shortlist', 'Mark withdrawn', 'Delete job…', 'Move to…'])
      expect(
        await page.getByRole('menuitem', { name, exact: true }).getAttribute('aria-disabled'),
      ).toBe('true');
    await page.getByRole('menuitem', { name: 'Cancel run', exact: true }).click();
    await expect.poll(() => controller.signal.aborted).toBe(true);
  },
);

test('whole-card mouse dragging still records a status without opening details', async () => {
  const body = page.locator(`#board-job-${card.id} :is(.job-card, .clay-job-card)`);
  const rect = (await body.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 15, rect.y + rect.height / 2, { steps: 5 });
  const target = page.locator('[data-status="shortlisted"]');
  await target.waitFor();
  const destination = (await target.boundingBox())!;
  await page.mouse.move(
    destination.x + destination.width / 2,
    destination.y + destination.height / 2,
    { steps: 15 },
  );
  await page.mouse.up();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('shortlisted');
  expect(await page.getByRole('dialog').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('crew shortcuts open required brief review and start an isolated run only after confirmation', async () => {
  await host.daemon.service.saveProfile(
    'experience.md',
    '# Experience\n\nBuilt fictional React interfaces.',
  );
  await page.reload();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Evaluate fit', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('region', { name: 'Application brief review', exact: true })
    .waitFor();
  expect(
    host.daemon.service.board.list<Run>('run').filter((run) => run.cardId === card.id),
  ).toEqual([]);
  await confirmFixtureApplication(host.request, card.id);
  await page.reload();
  await menu().click();
  await page.getByRole('menuitem', { name: 'Evaluate fit', exact: true }).click();
  await expect.poll(() => host.daemon.service.board.get<Card>('card', card.id).fit).not.toBeNull();
  expect(host.daemon.service.board.list<Run>('run')).toContainEqual(
    expect.objectContaining({
      cardId: card.id,
      purpose: 'fit',
      runtime: 'demo',
    }),
  );
});

test('touch menus fit a phone viewport and reach off-screen statuses through internal scrolling', async () => {
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  mobile.on('pageerror', (error) => errors.push(error.message));
  try {
    await mobile.goto(`${host.daemon.url}/pipeline`, { waitUntil: 'domcontentloaded' });
    const body = mobile.getByRole('button', {
      name: `Open ${card.title} at ${card.company}`,
      exact: true,
    });
    const box = (await body.boundingBox())!;
    const touch = await mobile.context().newCDPSession(mobile);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + 30, y: box.y + 30 }],
    });
    await mobile.locator('[data-slot="context-menu-content"]').waitFor();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    await mobile.keyboard.press('Escape');
    await mobile.locator('[data-slot="context-menu-content"]').waitFor({ state: 'detached' });
    expect(await mobile.getByRole('dialog').count()).toBe(0);
    await mobile.getByRole('button', { name: menuName(), exact: true }).tap();
    await mobile.getByRole('menuitem', { name: 'Move to…', exact: true }).tap();
    const popup = mobile.locator('[data-slot="dropdown-menu-sub-content"]');
    await popup.waitFor();
    await expect
      .poll(async () => {
        const box = await popup.boundingBox();
        return !!box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844;
      })
      .toBe(true);
    await mobile.getByRole('menuitem', { name: 'No response', exact: true }).tap();
    await expect
      .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
      .toBe('ghosted');
    expect(
      await mobile.getByRole('button', { name: /^Open \d/ }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(await mobile.locator('[data-dragging]').count()).toBe(0);
  } finally {
    await mobile.close();
  }
});

test('reduced motion keeps both the card and its menu button stationary on hover', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await page.reload();
    const job = page.locator(`#board-job-${card.id}`);
    await job.waitFor();
    const rects = () =>
      job.evaluate((element) => ({
        card: element.querySelector(':is(.job-card, .clay-job-card)')!.getBoundingClientRect().y,
        icon: element.querySelector('.job-actions-trigger')!.getBoundingClientRect().y,
      }));
    await page.mouse.move(10, 10);
    const before = await rects();
    await job.locator(':is(.job-card, .clay-job-card)').hover();
    expect(await rects()).toEqual(before);
    await menu().click();
    await page.locator('[data-slot="dropdown-menu-content"]').waitFor();
    expect(errors).toEqual([]);
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});

test('pipeline columns rank by fit, bound their cards, persist the Closed sort and reveal moved jobs', async () => {
  const board = host.daemon.service.board;
  board.record('card', { ...card, fit: 10 }, 'system', 'Fixture score');
  board.record('card', { ...next, state: 'shortlisted', fit: 100 }, 'system', 'Fixture score');
  for (let i = 0; i < 22; i++) {
    const job = host.daemon.service.createCard({ company: `Sort Studio ${i}`, title: 'Engineer' });
    board.record('card', { ...job, fit: i }, 'system', 'Fixture score');
  }
  await page.reload();
  const leads = page.getByRole('region', { name: /^Leads, (?:\d+ of )?\d+$/ });
  const companies = () => leads.locator('.clay-job-card-company').allTextContents();
  await expect.poll(async () => (await companies())[0]).toBe('Sort Studio 21');
  expect(await leads.locator('.draggable-job').count()).toBe(20);
  expect(await leads.getAttribute('aria-label')).toBe('Leads, 23');
  await leads.getByText('1–20 of 23', { exact: true }).waitFor();
  await leads.getByRole('button', { name: 'Next Leads page', exact: true }).click();
  await expect.poll(() => leads.locator('.draggable-job').count()).toBe(3);
  await leads.getByText('21–23 of 23', { exact: true }).waitFor();
  await leads.getByRole('button', { name: 'Previous Leads page', exact: true }).click();
  await expect.poll(() => leads.locator('.draggable-job').count()).toBe(20);
  await page.getByLabel('Search jobs', { exact: true }).fill('Fictional Studio');
  await expect.poll(async () => await companies()).toEqual(['Fictional Studio']);
  await page.getByLabel('Search jobs', { exact: true }).fill('');

  await page.getByRole('button', { name: /^Closed \d/ }).click();
  await page
    .getByRole('button', { name: 'Sort Closed jobs: Fit (high to low)', exact: true })
    .click();
  await page.getByRole('menuitemradio', { name: 'Recently updated', exact: true }).click();
  await page.getByRole('button', { name: /^Open \d/ }).click();
  await page.reload();
  await page.getByRole('button', { name: /^Closed \d/ }).click();
  await page
    .getByRole('button', { name: 'Sort Closed jobs: Recently updated', exact: true })
    .waitFor();
  await page.getByRole('button', { name: /^Open \d/ }).click();

  const nextMenu = page.getByRole('button', {
    name: `Actions for ${next.title} at ${next.company}`,
    exact: true,
  });
  await nextMenu.click();
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'New lead', exact: true }).press('Enter');
  await expect.poll(focusedLabel).toBe(`Actions for ${next.title} at ${next.company}`);
  expect(await leads.getAttribute('aria-label')).toBe('Leads, 24');
  expect(await leads.locator(`#board-job-${next.id}`).count()).toBe(1);
  expect((await companies())[0]).toBe(next.company);
  expect(errors).toEqual([]);
}, 30000);
