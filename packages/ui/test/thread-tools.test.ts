import { randomUUID } from 'node:crypto';
import type { AppUpdateInfo, ComputerApproval } from '@pitchcrew/core';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { seedAttention, type AttentionFixture } from './fixtures/attention.ts';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let fixture: AttentionFixture;
let browser: Browser;
let page: Page;
const errors: string[] = [];
const decisions: string[] = [];
const go = async (path: string, name: string) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(host.daemon.url + path);
  await page.locator(`[data-tool="${name}"]`).waitFor();
};
const checkFit = async () => {
  await expect
    .poll(() =>
      page.locator('.tw-tool').evaluate((tool) => {
        const outer = tool.getBoundingClientRect();
        const regions = [
          tool,
          ...tool.querySelectorAll<HTMLElement>('.tw-tool-scroll, .decide-sheet-scroll'),
        ];
        return (
          outer.right <= innerWidth + 1 &&
          outer.bottom <= innerHeight + 1 &&
          regions.every((region) => region.scrollWidth <= region.clientWidth + 1)
        );
      }),
    )
    .toBe(true);
};
const checkNarrow = async () => {
  const panel = page.locator('.tw-tool');
  await panel.evaluate((tool) => {
    tool.style.maxWidth = '340px';
  });
  await checkFit();
  await panel.evaluate((tool) => {
    tool.style.removeProperty('max-width');
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await checkFit();
};

beforeAll(async () => {
  host = await setup();
  fixture = await seedAttention(host.daemon.service);
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => localStorage.setItem('pitchcrew-thread-workspace-v1', 'true'));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.text().includes('Base UI')) errors.push(message.text());
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && /user-input|computer-approvals/.test(request.url()))
      decisions.push(request.url());
  });
}, 90000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
  expect(errors).toEqual([]);
  expect(decisions).toEqual([]);
});

test('ranked requests honor item links, retain answers across tabs and only act on confirmation', async () => {
  const question = 'question:' + fixture.questionId;
  await go('/?item=' + encodeURIComponent(question), 'home');
  const current = page.locator(`[data-needs-key="${question}"][data-open]`);
  const trigger = current.locator('[data-needs-trigger]');
  await trigger.waitFor();
  expect(await trigger.innerText()).toContain('Which project should lead the cover letter?');
  await current.getByRole('form', { name: /Which project should lead/ }).waitFor();
  await expect.poll(() => page.url()).not.toContain('item=');
  await trigger.press('Home');
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-needs-trigger')),
  ).toBe('browser:' + fixture.approvalId);
  const choice = current.getByRole('button', { name: /Design systems/ });
  await choice.click();
  await page.getByRole('tab', { name: 'Crew at work' }).click();
  await page.getByRole('heading', { name: 'Working now' }).waitFor();
  await page.getByRole('tab', { name: /Waiting/ }).click();
  expect(await choice.getAttribute('aria-pressed')).toBe('true');
  await checkNarrow();
  const recent = page.getByRole('tab', { name: 'Since last visit' });
  await recent.locator('.tw-notice-dot').waitFor();
  await recent.click();
  const notices = page.getByRole('region', { name: 'Notifications' });
  await notices.getByRole('link').first().waitFor();
  await page.getByRole('link', { name: 'Decision history' }).waitFor();
  await notices.getByRole('button', { name: 'Mark all read' }).click();
  await recent.locator('.tw-notice-dot').waitFor({ state: 'detached' });
  await checkNarrow();
  await page
    .getByRole('tabpanel')
    .getByRole('link', { name: /activity/i })
    .waitFor();
}, 30000);

test('the entire footer stays on one usable row at every sidebar width with requests waiting and an update available', async () => {
  const update: AppUpdateInfo = {
    current: { version: '0.1.0', commit: 'a'.repeat(40), packaged: true },
    automatic: true,
    status: 'available',
    checkedAt: '2026-10-20T00:00:00Z',
    latest: {
      commit: 'b'.repeat(40),
      url: 'https://github.com/HitBox38/PitchCrew/releases/tag/build-' + 'b'.repeat(40),
      version: '0.2.0',
      changes: ['Inline update actions'],
      moreChanges: false,
    },
    message: 'A newer Pitchcrew build is available.',
  };
  await page.route('**/api/app-updates**', (route) => route.fulfill({ json: update }));
  await go('/', 'home');
  const footer = page.locator('.tw-desk-row');
  const target = footer.getByRole('button', { name: /^Pitchcrew update/ });
  const settings = footer.getByRole('button', { name: 'Settings', exact: true });
  const middle = async (button: typeof target) => {
    const box = (await button.boundingBox())!;
    return box.y + box.height / 2;
  };
  // Nothing overflows, and an icon either shows at full size or is hidden, never squeezed.
  const fit = (width: number) =>
    footer.evaluate(
      (row, px) =>
        px +
        (Array.from(row.children).every(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ) &&
        row.scrollWidth <= row.clientWidth + 1 &&
        Array.from(row.querySelectorAll('svg')).every(
          (icon) =>
            getComputedStyle(icon).display === 'none' || icon.getBoundingClientRect().width >= 12,
        )
          ? 'px fits'
          : 'px overflows'),
      width,
    );
  await target.waitFor();
  const resize = page.getByRole('separator', { name: 'Resize sidebar' });
  await resize.press('Home');
  // 12px keyboard steps cross every footer breakpoint until the Workspace label returns.
  for (let width = 208; width <= 328; width += 12) {
    if (width > 208) await resize.press('ArrowRight');
    await expect.poll(() => resize.getAttribute('aria-valuenow')).toBe(String(width));
    await expect.poll(() => fit(width)).toBe(width + 'px fits');
    expect(await middle(target)).toBeCloseTo(await middle(settings), 0);
  }
  await resize.press('Home');
  await expect.poll(() => resize.getAttribute('aria-valuenow')).toBe('208');
  const menu = footer.getByRole('button', { name: 'Workspace' });
  await menu.locator('svg.tw-menu-icon').waitFor();
  await menu.click();
  await page.getByRole('menuitem', { name: 'Crew', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await resize.dblclick();
  await expect.poll(() => resize.getAttribute('aria-valuenow')).toBe('256');
  await page.unroute('**/api/app-updates**');
});

test('opening a job exposes a pending browser action, with one form per question and no automatic decisions', async () => {
  await go('/', 'home');
  const row = (company: string) => page.locator('.tw-link').filter({ hasText: company }).first();
  const initech = row('Initech');
  await initech.waitFor();
  const working = page.locator('.tw-shelf[data-shelf="Working"] .tw-status');
  await working.locator('svg.tw-working').first().waitFor();
  expect(await working.filter({ hasText: 'Working' }).count()).toBeGreaterThan(0);
  expect(await working.locator('time[datetime]').count()).toBe(await working.count());
  expect(await working.locator('time').first().textContent()).toMatch(/\d+m/);
  expect(await initech.locator('.tw-row-name').textContent()).toContain('Initech');
  expect(await initech.locator('.tw-meta').textContent()).toContain('Frontend Engineer');
  await initech.getByText('Awaiting approval', { exact: true }).waitFor();
  expect(await initech.getAttribute('title')).toContain('Holding a slot');
  const trigger = page.locator('[data-needs-trigger="browser:' + fixture.approvalId + '"]');
  const prompt = trigger.locator('.needs-ask');
  await page.getByRole('group', { name: 'Urgent', exact: true }).waitFor();
  expect(
    await initech.evaluate((row) => row.closest('.tw-shelf')?.getAttribute('data-shelf')),
  ).toBe('Active');
  const action = await prompt.textContent();
  expect(action).toContain('Submit application');
  await trigger.click();
  await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false');
  expect(await prompt.textContent()).toBe(action);
  await trigger.click();
  await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('true');
  expect(await prompt.textContent()).toBe(action);
  await initech.click();
  await page.waitForURL('**/chat/' + fixture.threads.initech);
  const card = page.getByRole('region', { name: 'Needs you in this thread' });
  const approve = card.getByRole('button', { name: 'Approve submission' });
  await approve.waitFor();
  await card.getByRole('button', { name: 'Reject' }).waitFor();
  await page.locator('.tc-session').waitFor();
  await page
    .locator('.tc-run-reason')
    .filter({ hasText: /Submit the fictional Initech application/ })
    .waitFor();
  const activity = page.getByRole('button', { name: /Submitter.*Show Activity/i });
  await activity.locator('.tc-summary').click();
  await page.getByText(/Run activity · 1 step/).waitFor();
  await page.getByRole('button', { name: /Submitter.*Hide Activity/i }).click();
  expect(decisions).toEqual([]);
  expect(
    await card.evaluate((element) => {
      const composer = element.closest('.tc-lane')?.querySelector('.tc-compose');
      return (
        composer &&
        element.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top + 1
      );
    }),
  ).toBe(true);
  expect(await approve.getAttribute('aria-keyshortcuts')).toBeNull();
  expect(await card.getByText(/Submit application/).count()).toBeGreaterThan(0);
  const details = card.getByRole('button', { name: 'Details', exact: true });
  const evidence = card.getByRole('button', { name: 'Enlarge the captured page' });
  await evidence.waitFor();
  await page
    .getByRole('list', { name: 'Recent activity' })
    .getByText('Preparing the application form')
    .waitFor();
  await card.getByText(/Ends about/).waitFor();
  await details.focus();
  await details.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true });
  expect(decisions).toEqual([]);
  await details.click();
  await card.getByRole('button', { name: 'Hide details' }).waitFor();
  await evidence.waitFor();
  await card.getByText('Waiting on this', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Exact action details', expanded: true }).waitFor();
  expect(await card.getByRole('link', { name: 'Open in Needs you' }).count()).toBe(0);
  const panel = card.locator('.needs-review-panel');
  const title = card.locator('.needs-headline');
  expect(await title.textContent()).toContain('Submit application');
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await evidence.scrollIntoViewIfNeeded();
    await panel.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const button = await approve.boundingBox();
    const label = await title.boundingBox();
    const bar = await card.locator('.tw-asks').boundingBox();
    expect(label!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
    expect(label!.y + label!.height).toBeLessThanOrEqual(button!.y);
    expect(button!.y + button!.height).toBeLessThanOrEqual(800);
    const composer = await page.locator('.tc-compose').boundingBox();
    expect(composer!.y + composer!.height).toBeLessThanOrEqual(801);
    if (width === 360) {
      expect((await panel.boundingBox())!.height).toBeGreaterThanOrEqual(232);
      expect(composer!.height).toBeLessThan(130);
      await page.locator('.tc-compose .chat-composer-mode').getByText('Supervised').waitFor();
      await page
        .locator('.tc-compose .chat-composer-recipient-name')
        .filter({ hasText: 'Submitter' })
        .waitFor();
      const preview = await evidence.boundingBox();
      expect(preview!.height).toBeGreaterThan(60);
      await card.locator('.needs-capture-host').waitFor();
      await card.locator('.needs-capture-caption time').waitFor();
      expect(preview!.y + preview!.height).toBeLessThan(button!.y);
      await page.locator('.tc-compose .chat-stop-response').getByText('Stop').waitFor();
    }
    expect(
      await approve.evaluate((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }),
    ).toBe(true);
  }
  await page.locator('.tc-compose .chat-rich-input').focus();
  await page.locator('.tc-compose .chat-composer-runtime').waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Queue drawer', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Job queue drawer' });
  await drawer.getByText(/Awaiting approval · Holding a slot/).waitFor();
  expect(await drawer.getByRole('link', { name: /Review approval for Initech/ }).count()).toBe(1);
  await drawer.getByRole('button', { name: 'Close queue' }).click();
  expect(decisions).toEqual([]);
  await row('Umbra Health').click();
  await page.waitForURL('**/chat/' + fixture.threads.umbra);
  const choice = page.getByRole('button', { name: /Design systems/ });
  await choice.waitFor();
  await page
    .locator('.tc-run-reason')
    .filter({ hasText: /Writer’s draft back in the queue/ })
    .waitFor();
  expect(await choice.count()).toBe(1);
  expect(await choice.getAttribute('aria-pressed')).toBe('false');
  expect(await page.locator('.pending-user-question button[aria-pressed="true"]').count()).toBe(0);
  const answer = page.getByRole('button', { name: 'Answer and continue' });
  expect(await answer.isDisabled()).toBe(true);
  const question = page.locator('.pending-user-question .user-question-actions');
  expect(await question.getByRole('button').allTextContents()).toEqual([
    'Answer and continue',
    'Cancel question',
    'Message without answering',
  ]);
  await choice.click();
  expect(await choice.getAttribute('aria-pressed')).toBe('true');
  expect(await answer.isEnabled()).toBe(true);
  await page.getByLabel('Add detail', { exact: false }).fill('Use the role-specific example.');
  expect(await choice.getAttribute('aria-pressed')).toBe('true');
  expect(decisions).toEqual([]);
}, 30000);

test('old pending links reveal the original ask in Waiting and decision history stays separate', async () => {
  await go('/inbox?decision=' + fixture.questionId, 'home');
  const question = page.locator(
    '[data-needs-key="question:' + fixture.questionId + '"][data-open]',
  );
  await question.getByRole('button', { name: /Design systems/ }).click();
  await question.getByLabel('Add detail (optional)').fill('Keep my example');
  expect(
    await question.getByRole('button', { name: /Design systems/ }).getAttribute('aria-pressed'),
  ).toBe('true');
  await page.getByRole('tab', { name: 'Since last visit' }).click();
  await page.getByRole('link', { name: 'Decision history' }).click();
  const history = page.getByRole('region', { name: 'Decision history' });
  await history.waitFor();
  await expect.poll(() => new URL(page.url()).searchParams.get('view')).toBe('history');
  expect(await history.getByRole('link', { name: /Pending/ }).count()).toBe(0);
  await checkNarrow();
  await page.getByRole('link', { name: 'Back to Needs you' }).click();
  await page.getByRole('region', { name: 'Ranked requests' }).waitFor();
  await go('/inbox?decision=' + fixture.approvalId, 'home');
  await page
    .locator('[data-needs-trigger="browser:' + fixture.approvalId + '"][aria-expanded="true"]')
    .waitFor();
  await checkNarrow();
  expect(decisions).toEqual([]);
}, 30000);

test('the workspace waiting line supports keyboard moves without deciding a request', async () => {
  await go('/queue', 'queue');
  const order = page.getByRole('list', { name: 'Workspace waiting order' });
  const grips = order.getByRole('button', { name: /^Reorder / });
  await grips.first().waitFor();
  const blocked = page.getByRole('region', { name: 'Blocked queues' });
  const review = blocked.getByRole('link', { name: /Review approval for Initech/ });
  await review.waitFor();
  expect(await blocked.getByRole('link', { name: /Review question for Umbra/ }).count()).toBe(1);
  expect(await blocked.getByRole('link', { name: /Review failure for Corvid/ }).count()).toBe(1);
  expect(await blocked.getByRole('button', { name: /^(Answer|Retry)$/ }).count()).toBe(0);
  const actions = await blocked
    .getByRole('link', { name: /^Review / })
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().right));
  expect(Math.max(...actions) - Math.min(...actions)).toBeLessThan(2);
  const titles = await page
    .locator('.tw-queue-line .queue-identity h3')
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().left));
  expect(Math.max(...titles) - Math.min(...titles)).toBeLessThan(2);
  const northwind = order.getByRole('button', { name: /Queue actions for Northwind/ });
  await northwind.click();
  const steps = page.getByRole('menuitem', { name: 'Show 1 queued step' });
  await steps.waitFor();
  expect(await page.locator('[role="menu"] [role="group"] [role="group"]').count()).toBe(0);
  await steps.click();
  const entries = order.getByRole('list', { name: /Steps for Northwind/ });
  await entries.waitFor();
  expect((await entries.boundingBox())!.width).toBeGreaterThan(
    (await order.boundingBox())!.width * 0.8,
  );
  await order.getByRole('button', { name: /Hide details for Northwind/ }).click();
  await expect.poll(() => northwind.evaluate((el) => el === document.activeElement)).toBe(true);
  const options = blocked.getByRole('button', { name: /Queue actions for Initech/ });
  await options.press('Enter');
  const add = page
    .getByRole('menu', { name: /Queue actions for Initech/ })
    .getByRole('menuitem', { name: 'Queue job action' });
  await add.focus();
  expect(await add.evaluate((button) => button === document.activeElement)).toBe(true);
  await add.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add queued action' });
  await dialog
    .getByText(/Initech/)
    .first()
    .waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const working = page.getByRole('region', { name: 'Working', exact: true });
  await working.getByRole('button', { name: /Queue actions for Halcyon/ }).click();
  await page.getByRole('menuitem', { name: 'Show run details' }).click();
  await working.locator('.queue-agent-runs').first().waitFor();
  await working.getByRole('button', { name: /Hide details for Halcyon/ }).click();
  await blocked.getByText(/Awaiting approval · Holding a slot/).waitFor();
  expect(
    await page
      .getByRole('region', { name: 'Working', exact: true })
      .getByText(/Initech/)
      .count(),
  ).toBe(0);
  const active = page.locator('.tw-shelf[data-shelf="Active"] .tw-row-name');
  const companies = async () =>
    (await active.allTextContents()).map((text) => text.replace(/^Unread /, ''));
  const waiting = async () =>
    (await companies()).filter((name) => ['Northwind', 'Kestrel AI', 'Tidepool'].includes(name));
  expect((await companies())[0]).toBe('Initech');
  expect(await waiting()).toEqual(['Northwind', 'Kestrel AI', 'Tidepool']);
  expect(await grips.first().getAttribute('aria-label')).toContain('Northwind');
  const persisted = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/api/queue/') &&
      response.ok(),
  );
  await grips.nth(1).press('ArrowUp');
  await persisted;
  await expect.poll(() => grips.first().getAttribute('aria-label')).toContain('Kestrel AI');
  await go('/queue', 'queue');
  await expect.poll(() => grips.first().getAttribute('aria-label')).toContain('Kestrel AI');
  await expect.poll(waiting).toEqual(['Kestrel AI', 'Northwind', 'Tidepool']);
  await checkNarrow();
  await go('/queue', 'queue');
  await expect.poll(() => grips.first().getAttribute('aria-label')).toContain('Kestrel AI');
  await order.getByText(/Next in line/).waitFor();
  const destination = new URL((await review.getAttribute('href'))!, page.url());
  expect(destination.searchParams.get('item')).toBe('browser:' + fixture.approvalId);
  await review.click();
  await page
    .locator('[data-needs-trigger="browser:' + fixture.approvalId + '"][aria-expanded="true"]')
    .waitFor();
  // The desk consumes the deep link after revealing its target.
  await expect.poll(() => new URL(page.url()).searchParams.get('item')).toBeNull();
  await go('/queue', 'queue');
  await blocked.getByRole('link', { name: /Review failure for Corvid/ }).click();
  const retry = page.getByRole('button', { name: /^Retry\b/ });
  await retry.waitFor();
  expect(await retry.isEnabled()).toBe(true);
  expect(await page.getByRole('button', { name: 'Skip and continue' }).isEnabled()).toBe(true);
  expect(decisions).toEqual([]);
}, 30000);

test.each(['Job tools', 'thread'])(
  'a cancelled Job tools request cannot override a later switch to the %s',
  async (destination) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(host.daemon.url + '/?job=' + fixture.cards.quill);
    const panel = page.locator('.tw-inspector');
    await page.getByRole('button', { name: 'Job tools', exact: true }).click();
    await panel.getByRole('tab', { name: 'Application' }).click();
    await panel.getByRole('button', { name: 'Edit brief', exact: true }).click();
    const edit = panel.getByRole('textbox', { name: 'Company context', exact: true });
    await edit.fill('Unsaved test changes');
    const target = page.locator('.tw-list .tw-link').filter({ hasText: 'Northwind' });
    const openTarget = async () => {
      await target.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Job tools', exact: true }).click();
    };
    const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await openTarget();
    await discard.getByRole('button', { name: 'Keep editing' }).click();
    await expect.poll(() => edit.inputValue()).toBe('Unsaved test changes');
    if (destination === 'Job tools') await openTarget();
    else await target.click();
    await discard.getByRole('button', { name: 'Discard changes' }).click();
    await expect.poll(() => page.locator('.tw-title').textContent()).toContain('Northwind');
    if (destination === 'Job tools') {
      await panel.getByRole('tab', { name: 'Posting', selected: true }).waitFor();
      await panel.getByRole('button', { name: 'Close job tools' }).click();
    } else {
      await page.locator('.tw-row[data-current]').filter({ hasText: 'Northwind' }).waitFor();
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
      expect(await panel.count()).toBe(0);
    }
    expect(decisions).toEqual([]);
  },
  30000,
);

test('old pipeline links open one searchable job list with stage filters, actions and bulk fit', async () => {
  await go('/pipeline?mode=board', 'pipeline');
  const job = page.locator(`[data-board-job="${fixture.cards.northwind}"]`);
  const list = page.getByRole('list', { name: 'Job threads' });
  await list.waitFor();
  await page.getByRole('navigation', { name: 'Manage job threads' }).waitFor();
  expect(await page.getByRole('navigation', { name: 'Threads', exact: true }).count()).toBe(0);
  const ordered = await list
    .locator('.tw-job-summary')
    .filter({ hasText: /in line/ })
    .allTextContents();
  expect(ordered).toHaveLength(3);
  expect(ordered[0]).toMatch(/Next in line/);
  expect(ordered[1]).toMatch(/2nd in line/);
  expect(ordered[2]).toMatch(/3rd in line/);
  const stages = page.getByRole('group', { name: 'Jobs by stage' });
  const shortlist = stages.getByRole('button', { name: /Shortlisted 1/ });
  await shortlist.click();
  await expect.poll(() => list.getByRole('listitem').count()).toBe(1);
  await stages.getByRole('button', { name: /All open/ }).click();
  await job.waitFor();
  await list
    .getByText(/running for \d+m/)
    .first()
    .waitFor();
  expect(await page.getByRole('button', { name: /^(Board|Table)$/ }).count()).toBe(0);
  const opener = job.locator('.tw-job-open');
  await opener.click({ button: 'right' });
  await page.getByRole('menu', { name: 'Job actions' }).waitFor();
  await page.keyboard.press('Escape');
  await expect.poll(() => opener.evaluate((el) => el === document.activeElement)).toBe(true);
  await job.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: /Move to/ }).waitFor();
  await page.getByRole('menuitem', { name: /Delete job/ }).click();
  await page.getByRole('button', { name: 'Keep job' }).click();
  await job.getByRole('button', { name: /Open .* at Northwind/ }).press('x');
  await expect.poll(() => job.getByRole('checkbox').isChecked()).toBe(true);
  await page.getByRole('button', { name: 'Evaluate fit for 1 job', exact: true }).waitFor();
  const search = page.getByRole('searchbox', { name: 'Search jobs' });
  await search.fill('Kestrel');
  expect(await list.getByRole('listitem').count()).toBe(1);
  await page.getByRole('checkbox', { name: 'All shown' }).click();
  await page.getByRole('button', { name: 'Evaluate fit for 2 jobs', exact: true }).waitFor();
  await page.getByText('2 selected · 1 hidden').waitFor();
  await checkNarrow();
  await page.getByRole('button', { name: 'Evaluate fit for 2 jobs', exact: true }).click();
  const report = page.getByRole('region', { name: 'Evaluate fit results' });
  await expect.poll(() => report.getByText(/^Already queued/).count()).toBe(2);
  await checkFit();
  await report.getByRole('button', { name: 'Dismiss' }).click();
  await page.locator('.tw-job-filters').getByRole('button', { name: 'Cancel' }).click();
  await search.fill('');
  await shortlist.click();
  await page.locator(`[data-board-job="${fixture.cards.quill}"]`).waitFor();
  await stages.getByRole('button', { name: /Leads/ }).click();
  await job.waitFor();
  const stage = page.getByRole('combobox', { name: 'Filter open jobs by activity' });
  await expect.poll(() => stage.textContent()).toContain('Filter by activity');
  await stage.click();
  await page.getByRole('option', { name: 'All activity', exact: true }).click();
  await expect
    .poll(() => stages.getByRole('button', { name: /All open/ }).getAttribute('aria-pressed'))
    .toBe('true');
  await stage.click();
  await page.getByRole('option', { name: 'Working', exact: true }).click();
  await expect.poll(() => stage.textContent()).toContain('Working');
  await go('/pipeline?mode=table&view=not-scored', 'pipeline');
  await job.waitFor();
  await expect.poll(() => stage.textContent()).toContain('Not scored');
  expect(await list.getByText('Quill Studio', { exact: false }).count()).toBe(0);
  await job.getByRole('button', { name: /Open .* at Northwind/ }).click();
  await expect.poll(() => new URL(page.url()).pathname).not.toBe('/pipeline');
  await expect.poll(() => page.locator('.tw-title').textContent()).toContain('Northwind');
}, 30000);

test('the sidebar exposes queue, job import and the guarded job editor', async () => {
  await go('/', 'home');
  await page.getByRole('button', { name: 'Workspace' }).click();
  await page.getByRole('menuitem', { name: 'Queue', exact: true }).click();
  await page.getByRole('list', { name: 'Workspace waiting order' }).waitFor();
  const forward = page.getByRole('button', { name: 'Forward', exact: true });
  await expect.poll(() => forward.isDisabled()).toBe(true);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.locator('[data-tool="home"]').waitFor();
  await forward.click();
  await page.getByRole('list', { name: 'Workspace waiting order' }).waitFor();
  await expect.poll(() => forward.isDisabled()).toBe(true);
  await page.getByRole('button', { name: 'Filter threads' }).click();
  await page.getByRole('menuitemradio', { name: 'Unread' }).waitFor();
  expect(await page.getByRole('menuitem', { name: /Manage jobs|New / }).count()).toBe(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Workspace' }).click();
  await page.getByRole('menuitem', { name: 'New standalone chat' }).waitFor();
  await page.getByRole('menuitem', { name: 'Manage jobs' }).click();
  await page.getByRole('button', { name: 'More ways to add' }).click();
  await page.getByRole('menuitem', { name: /Import applications/ }).click();
  await page.getByRole('dialog', { name: 'Import applications' }).waitFor();
  await page.keyboard.press('Escape');
  const job = page.locator(`[data-board-job="${fixture.cards.northwind}"]`);
  await job.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Open details' }).click();
  const inspector = page.getByRole('complementary', { name: 'Job tools' });
  await inspector.getByRole('button', { name: 'Edit job', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Edit job' });
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
}, 30000);

test('agent search and activity links work in narrow windows', async () => {
  await go('/crew', 'crew');
  await page.getByRole('searchbox', { name: 'Find an agent' }).waitFor();
  await checkNarrow();
  await page.getByRole('searchbox', { name: 'Find an agent' }).fill('Scout');
  const results = page.getByRole('region', { name: 'Agents', exact: true });
  await results.getByRole('button', { name: 'Configure Scout' }).waitFor();
  expect(await results.getByRole('button', { name: /^Configure / }).count()).toBe(1);
  await go('/activity?kind=run', 'activity');
  await page.locator('.tw-log li').first().waitFor();
  await checkNarrow();
  const search = page.getByRole('searchbox', { name: 'Search activity' });
  await search.fill('Umbra Health');
  await page
    .locator('.tw-log')
    .getByRole('link', { name: /Umbra Health.*Open run/ })
    .first()
    .waitFor();
  await search.fill('fictional filter');
  await page.getByRole('heading', { name: 'No matching activity' }).waitFor();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.locator('.tw-log li').first().waitFor();
  await expect.poll(() => new URL(page.url()).search).toBe('');
}, 30000);

test('a new approval reopens after collapse and a live queue transition keeps the job form', async () => {
  await go('/', 'home');
  await page.getByRole('button', { name: 'Filter threads' }).click();
  await page.getByRole('menuitemradio', { name: 'Needs you' }).click();
  await page.locator('.tw-list .tw-link').filter({ hasText: 'Initech' }).click();
  const dock = page.getByRole('region', { name: 'Needs you in this thread' });
  const approve = dock.getByRole('button', { name: 'Approve submission' });
  await approve.waitFor();
  await page
    .locator('.tw-results')
    .getByText(/Needs you/)
    .waitFor();
  await dock.locator('.tw-asks button').first().click();
  await approve.waitFor({ state: 'detached' });
  const board = host.daemon.service.board;
  const old = board.get<ComputerApproval>('computer_approval', fixture.approvalId);
  const retire = (approval: ComputerApproval) =>
    board.record(
      'computer_approval',
      { ...approval, status: 'rejected', decidedAt: new Date().toISOString() },
      'user',
      'Fixture rejection',
    );
  // Another device's older request arrives before the collapsed one retires.
  const earlier = {
    ...old,
    id: randomUUID(),
    createdAt: new Date(Date.parse(old.createdAt) - 1000).toISOString(),
  };
  board.record('computer_approval', earlier, 'submitter', 'Earlier request arrived');
  await dock.locator('[data-needs-key="browser:' + earlier.id + '"]').waitFor();
  expect(await dock.locator('.tw-asks button').count()).toBe(2);
  await approve.waitFor();
  const pills = dock.locator('.tw-asks button');
  await pills.first().click();
  await approve.waitFor({ state: 'detached' });
  await pills.last().click();
  await dock.locator('[data-needs-key="browser:' + old.id + '"]').waitFor();
  await pills.last().click();
  // Closing the older card must not undo the explicit collapse of its sibling.
  expect(await dock.locator('.tw-asks button[aria-expanded=true]').count()).toBe(0);
  await approve.waitFor({ state: 'detached' });
  retire(earlier);
  await expect.poll(() => dock.locator('.tw-asks button').count()).toBe(1);
  await approve.waitFor({ state: 'detached' });
  retire(old);
  const next = { ...old, id: randomUUID(), createdAt: new Date().toISOString() };
  board.record('computer_approval', next, 'submitter', 'Fixture replacement request');
  await dock.locator('[data-needs-key="browser:' + next.id + '"]').waitFor();
  await approve.waitFor();
  await go('/queue', 'queue');
  const blocked = page.getByRole('region', { name: 'Blocked queues' });
  await blocked.getByRole('button', { name: /Queue actions for Initech/ }).click();
  await page.getByRole('menuitem', { name: 'Queue job action' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add queued action' });
  await dialog
    .getByText(/Initech/)
    .first()
    .waitFor();
  retire(next);
  await page
    .locator('.tw-queue-line')
    .filter({ hasText: 'Initech' })
    .locator('.queue-row-actions button[aria-label^="Open "]')
    .waitFor();
  await dialog
    .getByText(/Initech/)
    .first()
    .waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(decisions).toEqual([]);
}, 30000);

test('the sidebar keeps folds and scope across reloads, and the keyboard browses without opening', async () => {
  await go('/', 'home');
  const shelf = (name: string) => page.locator(`.tw-shelf[data-shelf="${name}"]`);
  const title = (name: string) => shelf(name).locator('.tw-shelf-title');
  await title('Active').click();
  await expect.poll(() => title('Active').getAttribute('aria-expanded')).toBe('false');
  // A folded shelf still says how many rows wait on the user.
  await shelf('Active').locator('.tw-shelf-waiting').waitFor();
  expect(await shelf('Active').locator('.tw-link').count()).toBe(0);
  await go('/', 'home');
  expect(await title('Active').getAttribute('aria-expanded')).toBe('false');
  await title('Active').click();
  await shelf('Active').locator('.tw-link').first().waitFor();

  const url = page.url();
  const focused = () =>
    page.evaluate(
      () => document.activeElement?.getAttribute('data-thread') ?? document.activeElement?.id,
    );
  await page.keyboard.press('/');
  await expect.poll(focused).toBe('tw-search');
  await page.keyboard.press('ArrowDown');
  const first = await focused();
  expect(first).toMatch(/^(job|chat):/);
  await page.keyboard.press('ArrowDown');
  await expect.poll(focused).not.toBe(first);
  await page.keyboard.press('ArrowUp');
  await expect.poll(focused).toBe(first);
  // Shelf titles are stops too, then search sits above the list.
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className))
    .toContain('tw-shelf-title');
  await page.keyboard.press('ArrowUp');
  await expect.poll(focused).toBe('tw-search');
  expect(page.url()).toBe(url);

  await page.getByRole('button', { name: 'Filter threads' }).click();
  await page.getByRole('menuitemradio', { name: 'Jobs', exact: true }).click();
  const status = page.locator('.tw-results');
  await status.getByText('Showing jobs').waitFor();
  expect(await page.locator('.tw-project-heading[data-chat]').count()).toBe(0);
  await go('/', 'home');
  await status.getByText('Showing jobs').waitFor();
  await status.getByRole('button', { name: 'Show all' }).click();
  await page.locator('.tw-project-heading[data-chat]').first().waitFor();

  // A chat moved to Active can always go back to Chats.
  const key = await shelf('Chats')
    .locator('.tw-link[data-thread^="chat:"]')
    .first()
    .getAttribute('data-thread');
  const link = (name: string) => shelf(name).locator('.tw-link[data-thread="' + key + '"]');
  const move = async (label: string) => {
    await page
      .locator('.tw-row')
      .filter({ has: page.locator('.tw-link[data-thread="' + key + '"]') })
      .locator('.tw-options')
      .click();
    await page.getByRole('menuitem', { name: label }).click();
  };
  await move('Move to Active');
  await link('Active').waitFor();
  await move('Move to Chats');
  await link('Chats').waitFor();
  expect(errors).toEqual([]);
}, 30000);
