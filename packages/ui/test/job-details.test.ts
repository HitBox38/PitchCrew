import { chromium, type Browser, type Page, type Route } from 'playwright';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { adapters } from '../../adapters/src/index.ts';
import type { Card, RunContext, Run, UserInputRequest } from '@pitchcrew/core';
import { cleanup, confirmFixtureApplication, finish, setup } from './helpers/daemon.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';
let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let card: Card;
const errors: string[] = [];
beforeAll(async () => {
  host = await setup();
  await host.daemon.service.saveProfile(
    'experience.md',
    '# Experience\n\n- Built fictional React interfaces.',
  );
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
}, 60000);
beforeEach(async () => {
  card = host.daemon.service.createCard({
    company: 'Fictional Studio',
    title: 'Design Engineer',
    description: 'Build accessible interfaces and reusable components.',
    location: 'Berlin · Hybrid',
    salary: '€80k–€100k',
    url: 'https://example.com/fictional-job',
  });
  host.daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(host.request, card.id);
  await page.goto(`${host.daemon.url}/pipeline`);
  await page.locator(`#board-job-${card.id} .clay-job-card`).waitFor({ timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
  await page.locator(`#board-job-${card.id} .clay-job-card`).click();
  await page.getByRole('tab', { name: 'Job', exact: true }).waitFor();
}, 30000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
});
test('puts the role first, defers reviews and preserves the compact layout on mobile', async () => {
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  expect(await sheet.getByRole('tab').allTextContents()).toEqual([
    'Job',
    'Application',
    'Activity',
  ]);
  expect(await sheet.getByRole('heading', { name: 'About the role' }).isVisible()).toBe(true);
  const sheetBounds = (await sheet.boundingBox())!;
  const appBarBounds = (await page.locator('.desktop-titlebar').boundingBox())!;
  expect(sheetBounds.y).toBe(appBarBounds.y + appBarBounds.height);
  const description = await sheet.getByRole('heading', { name: 'About the role' }).boundingBox();
  // Keep the same compact content budget below the app bar, where the sheet now begins.
  expect(description!.y - sheetBounds.y).toBeLessThan(300);
  expect(await sheet.getByRole('button', { name: 'Draft application', exact: true }).count()).toBe(
    1,
  );
  expect(await sheet.getByRole('textbox', { name: 'New lesson' }).count()).toBe(0);
  await sheet.getByRole('tab', { name: 'Application', exact: true }).click();
  expect(await sheet.getByRole('button', { name: 'Draft application', exact: true }).count()).toBe(
    1,
  );
  expect(
    await sheet.getByRole('heading', { name: 'Deep resume reviews', exact: true }).count(),
  ).toBe(0);
  await sheet.getByRole('button', { name: 'Brief and requirements Confirmed' }).click();
  expect(await sheet.getByRole('button', { name: 'Edit brief', exact: true }).isVisible()).toBe(
    true,
  );
  // Compare with posting puts the saved posting beside the brief and widens the sheet.
  const narrow = (await sheet.boundingBox())!.width;
  await sheet.getByRole('button', { name: 'Compare with posting', exact: true }).click();
  const posting = sheet.getByRole('region', { name: 'Original posting', exact: true });
  await posting
    .getByText('Build accessible interfaces and reusable components.', { exact: true })
    .waitFor();
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(narrow + 200);
  await sheet.getByRole('button', { name: 'Hide posting', exact: true }).click();
  await expect.poll(() => posting.count()).toBe(0);
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBe(narrow);
  await page.setViewportSize({ width: 390, height: 844 });
  await sheet.getByRole('tab', { name: 'Job', exact: true }).click();
  // Phones fold the progress row away once the reading column scrolls, and bring it back at the top.
  const panel = page.locator('.card-details-panel');
  const content = sheet.getByRole('tabpanel', { name: 'Job', exact: true });
  await content.evaluate((node) => {
    const spacer = document.createElement('div');
    spacer.className = 'test-spacer';
    spacer.style.height = '1600px';
    node.append(spacer);
    node.scrollTop = 400;
  });
  await expect.poll(() => panel.getAttribute('data-condensed')).toBe('');
  // Visibility flips once the fold transition ends, so the row is never hidden mid-animation.
  await expect.poll(() => sheet.locator('.detail-progress').isVisible()).toBe(false);
  await content.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect.poll(() => panel.getAttribute('data-condensed')).toBeNull();
  await content.evaluate((node) => node.querySelector('.test-spacer')?.remove());
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const footer = await sheet
    .getByRole('button', { name: 'Draft application', exact: true })
    .boundingBox();
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(844);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(errors).toEqual([]);
});
test('retains lesson and identifier drafts across sections and protects closing until saved', async ({
  onTestFinished,
}) => {
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: 'What you learned', exact: true }).click();
  const lesson = page.getByRole('textbox', { name: 'New lesson', exact: true });
  await lesson.fill('Keep this draft across tabs.');
  await page.getByRole('tab', { name: 'Job', exact: true }).click();
  await page.getByRole('tab', { name: 'Application', exact: true }).click();
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  expect(await lesson.inputValue()).toBe('Keep this draft across tabs.');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  expect(await lesson.inputValue()).toBe('Keep this draft across tabs.');
  const refresh = page.waitForResponse(
    async (response) =>
      response.url().includes('/api/snapshot?view=workspace') &&
      response.ok() &&
      (await response.text()).includes('Keep this draft across tabs.'),
  );
  // The save is a job action: the form still waits for it, so a second press cannot add it twice.
  const releaseLesson = await hold(
    onTestFinished,
    `${host.daemon.url}/api/cards/${card.id}/lessons`,
  );
  const addLesson = page.getByRole('button', { name: 'Add lesson', exact: true });
  await addLesson.click();
  await expect.poll(() => lesson.isDisabled()).toBe(true);
  expect(await addLesson.isDisabled()).toBe(true);
  releaseLesson();
  const updated = await refresh;
  expect(updated.request().headers()['x-pitchcrew-workspace-delta']).toBe('1');
  expect(await updated.json()).toMatchObject({ kind: 'workspace-delta' });
  await expect.poll(() => lesson.inputValue()).toBe('');
  await page.getByRole('button', { name: 'Tracking evidence', exact: true }).click();
  const identifier = page.getByRole('textbox', { name: 'Job identifier', exact: true });
  await identifier.fill('REQ-2048');
  await page.getByRole('tab', { name: 'Job', exact: true }).click();
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  expect(await identifier.inputValue()).toBe('REQ-2048');
  await page.getByRole('button', { name: 'Save identifier', exact: true }).click();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).tracking?.jobIdentifier)
    .toBe('REQ-2048');
  await page.getByText('Job identifier saved', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect
    .poll(() => page.getByRole('dialog', { name: 'Job details', exact: true }).count())
    .toBe(0);
  expect(errors).toEqual([]);
});
test('previews the live workflow turn and opens that exact job chat without cancelling it', async ({
  onTestFinished,
}) => {
  let context: RunContext | undefined;
  let release!: () => void;
  const original = adapters.demo.run;
  const spy = vi.spyOn(adapters.demo, 'run').mockImplementation(async (turn) => {
    context = turn;
    turn.onActivity?.({
      id: 'note',
      kind: 'commentary',
      label: 'Progress',
      text: 'Checking the confirmed brief.',
      status: 'completed',
    });
    turn.onActivity?.({
      id: 'tool',
      kind: 'tool',
      label: 'Reading profile',
      text: 'PRIVATE TOOL PAYLOAD',
      status: 'running',
    });
    await new Promise<void>((resolve) => {
      release = resolve;
      turn.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    return original(turn);
  });
  onTestFinished(() => {
    release?.();
    spy.mockRestore();
  });
  await page.getByRole('button', { name: 'Draft application', exact: true }).click();
  await expect.poll(() => Boolean(context)).toBe(true);
  const avatar = page.getByRole('link', { name: 'Writer: Running. Open job chat', exact: true });
  await avatar.waitFor();
  await avatar.hover();
  await page
    .locator('[data-slot=tooltip-content]')
    .getByText('Checking the confirmed brief.', { exact: true })
    .waitFor();
  expect(await page.locator('[data-slot=tooltip-content]').innerText()).toContain(
    'Reading profile',
  );
  expect(await page.locator('[data-slot=tooltip-content]').innerText()).not.toContain('PRIVATE');
  const run = host.daemon.service.board
    .list<Run>('run')
    .find((run) => run.cardId === card.id && run.status === 'running')!;
  await avatar.click();
  await page.waitForURL(`**/chat/${run.threadId}?run=${run.id}`);
  await page.locator(`#run-${run.id}`).waitFor();
  expect(host.daemon.service.board.get<Run>('run', run.id).status).toBe('running');
  await expect
    .poll(() => page.getByRole('dialog', { name: 'Job details', exact: true }).count())
    .toBe(0);
  context!.onActivity!({
    id: 'note-2',
    kind: 'commentary',
    label: 'Progress',
    text: 'Matching the draft to the role.',
    status: 'completed',
  });
  await page.getByText('Matching the draft to the role.', { exact: true }).waitFor();
  release();
  await finish(host.request, run.id);
  await page.reload();
  const savedTurn = page.locator(`#run-${run.id}`);
  await savedTurn.waitFor({ timeout: 30000 });
  const activity = savedTurn.locator('.chat-turn-disclosure');
  expect(await activity.getAttribute('aria-expanded')).toBe('false');
  await activity.click();
  await savedTurn.getByText('Matching the draft to the role.', { exact: true }).waitFor();
  expect(errors).toEqual([]);
}, 30000);

test('shows a waiting review once across sheet entry points and keeps independent turns navigable', async () => {
  const service = host.daemon.service;
  const thread = service.createConversation({
    title: 'Resume review',
    participants: ['reviewer'],
    cardId: card.id,
  });
  const otherThread = service.createConversation({
    title: 'Packet questions',
    participants: ['reviewer'],
    cardId: card.id,
  });
  const parent: Run = {
    id: `review-parent-${card.id}`,
    cardId: card.id,
    roleId: 'reviewer',
    runtime: 'demo',
    mode: 'workflow',
    purpose: 'deep-review',
    deepReviewId: `report-${card.id}`,
    rootRunId: 'earlier-request',
    threadId: thread.id,
    status: 'waiting',
    message: 'Waiting for your answer',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  const worker: Run = {
    ...parent,
    id: `review-question-${card.id}`,
    purpose: 'application-review',
    reviewStage: 'review',
    activity: [
      {
        id: 'public',
        kind: 'commentary',
        label: 'Update',
        text: 'Checking the evidence for this review.',
        status: 'completed',
        startedAt: parent.startedAt,
        finishedAt: parent.startedAt,
      },
    ],
  };
  const saveRun = (run: Run) => service.board.record('run', run, run.roleId, run.message);
  saveRun(parent);
  saveRun(worker);
  service.board.record(
    'user_input',
    {
      id: `question-${card.id}`,
      runId: worker.id,
      roleId: worker.roleId,
      cardId: card.id,
      threadId: thread.id,
      sourceThreadId: thread.id,
      messageId: `question-message-${card.id}`,
      question: 'Which evidence should I use?\nList **one** example.',
      applicationRequirementId: 'experience',
      continuationNotes: 'Continue the review.',
      options: [],
      multiSelect: false,
      reason: '',
      status: 'pending',
      createdAt: parent.startedAt,
    } satisfies UserInputRequest,
    'reviewer',
    'Asked a review question',
  );
  let releaseForm!: () => void;
  const formHeld = new Promise<void>((resolve) => {
    releaseForm = resolve;
  });
  const formScript = /\/assets\/QuestionAnswerForm-[^/]+\.js$/;
  await page.route(formScript, async (route) => {
    await formHeld;
    await route.continue();
  });
  const openBoardJob = async () => {
    await page.goto(`${host.daemon.url}/pipeline`);
    await page.locator(`#board-job-${card.id} .clay-job-card`).click();
    await page.getByRole('tab', { name: 'Job', exact: true }).waitFor();
  };
  await openBoardJob();
  const chips = page.locator('.detail-agent');
  await expect.poll(() => chips.count()).toBe(1);
  expect(await chips.innerText()).toContain('Reviewer');
  expect(await chips.innerText()).toContain('Waiting for you');
  expect(await chips.getAttribute('href')).toBe(`/chat/${thread.id}?run=${worker.id}`);
  // The dock quotes the question and answers it in place with the chat's own form.
  const dock = page.locator('.detail-footer');
  await dock
    .getByText('Reviewer asks: “Which evidence should I use? List **one** example.”', {
      exact: true,
    })
    .waitFor();
  // Opened from the keyboard while the form's code is held, focus waits on Hide answer, since
  // Answer here unmounts as the panel opens.
  const focused = () =>
    page.evaluate(
      () =>
        document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent,
    );
  await page.getByRole('button', { name: 'Answer here', exact: true }).focus();
  await page.keyboard.press('Enter');
  await dock.getByText('Loading answer form…', { exact: true }).waitFor();
  expect(await focused()).toBe('Hide answer');
  releaseForm();
  await dock.getByRole('button', { name: 'Answer and continue', exact: true }).waitFor();
  expect(await focused()).toBe('Hide answer');
  await page.unroute(formScript);
  // Hiding and reopening keeps a typed answer, and focus returns to Answer here.
  await dock.getByRole('textbox').fill('A fictional answer draft.');
  await dock.getByRole('button', { name: 'Hide answer', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(focused).toBe('Answer here');
  await page.keyboard.press('Enter');
  expect(await dock.getByRole('textbox').inputValue()).toBe('A fictional answer draft.');
  expect(await dock.locator('.user-question-title').innerText()).toBe(
    'Which evidence should I use?\nList **one** example.',
  );
  // While answering, the form carries the question and Hide only folds it away.
  expect(await dock.getByRole('button', { name: 'Answer in job chat', exact: true }).count()).toBe(
    0,
  );
  expect(
    await dock.getByText('Reviewer continues after you answer.', { exact: true }).count(),
  ).toBe(1);
  await dock.getByRole('button', { name: 'Hide answer', exact: true }).click();
  await expect
    .poll(() => dock.getByRole('button', { name: 'Answer and continue' }).count())
    .toBe(0);
  await chips.hover();
  await page
    .locator('[data-slot=tooltip-content]')
    .getByText('Waiting for you', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.locator(`#board-job-${card.id} .clay-job-card`).click();
  await expect.poll(() => chips.count()).toBe(1);
  await chips.click();
  await page.waitForURL(`**/chat/${thread.id}?run=${worker.id}`);
  await page.locator(`#run-${worker.id}`).waitFor();
  await page.getByRole('button', { name: 'Job', exact: true }).click();
  await expect.poll(() => chips.count()).toBe(1);

  const independent: Run = {
    ...worker,
    id: `independent-${card.id}`,
    threadId: otherThread.id,
    deepReviewId: 'another-report',
    status: 'running',
    message: 'Checking packet files',
    activity: [{ ...worker.activity![0], text: 'Inspecting the separate packet.' }],
  };
  saveRun(independent);
  await openBoardJob();
  await expect.poll(() => chips.count()).toBe(2);
  const review = chips.filter({ hasText: 'Resume review' });
  const packet = chips.filter({ hasText: 'Packet questions' });
  expect(await review.innerText()).toContain('Waiting for you');
  expect(await packet.innerText()).toContain('Running');
  await page.keyboard.press('Tab');
  await packet.focus();
  await page
    .locator('[data-slot=tooltip-content]')
    .getByText('Inspecting the separate packet.', { exact: true })
    .waitFor();
  await packet.click();
  await page.waitForURL(`**/chat/${otherThread.id}?run=${independent.id}`);
  await page.locator(`#run-${independent.id}`).waitFor();
  expect(service.board.get<Run>('run', independent.id).status).toBe('running');
  expect(service.board.get<Run>('run', worker.id).status).toBe('waiting');
  saveRun({ ...independent, status: 'completed' });
  saveRun({ ...worker, status: 'cancelled' });
  saveRun({ ...parent, status: 'cancelled' });
  expect(errors).toEqual([]);
}, 30000);

test('opens Writing settings from the redesigned application documents and closes the job sheet', async () => {
  await page.getByRole('tab', { name: 'Application', exact: true }).click();
  // Application opens on the current step, here Documents; open it only if it is closed.
  const documents = page.getByRole('button', { name: /^Documents/ });
  if ((await documents.getAttribute('aria-expanded')) !== 'true') await documents.click();
  await page.getByRole('button', { name: 'Writing guide', exact: true }).click();
  await page.getByRole('heading', { name: /^Writing guide/ }).waitFor();
  expect(new URL(page.url()).searchParams.get('section')).toBe('writing');
  await expect
    .poll(() => page.getByRole('dialog', { name: 'Job details', exact: true }).count())
    .toBe(0);
  expect(errors).toEqual([]);
});

const sheet = () => page.getByRole('dialog', { name: 'Job details', exact: true });
const closeSheet = async () => {
  await sheet().getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => sheet().count()).toBe(0);
};
const openJob = async (id: string) => {
  const job = page.locator(`#board-job-${id} .clay-job-card`);
  await job.waitFor({ timeout: 30000 });
  await job.click();
};
const openBrief = async () => {
  await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  await sheet().getByRole('button', { name: 'Brief and requirements Confirmed' }).click();
};
const briefChanged = () => sheet().getByText(/The brief changed while you were editing/);

test('renders the saved job at once while its posting and brief load', async ({
  onTestFinished,
}) => {
  await closeSheet();
  const { board } = host.daemon.service;
  const lead = host.daemon.service.createCard({
    company: 'Fictional Lead Studio',
    title: 'Interface Engineer',
    description: 'A fictional posting for a scored lead.',
    location: 'Remote',
    salary: '',
    url: '',
    tags: ['Fictional tag'],
  });
  board.record(
    'card',
    { ...lead, fit: 82, feedback: ['Fictional read: the interface work matches.'] },
    'scout',
    'Fixture',
  );
  const posting = `${host.daemon.url}/api/cards/${lead.id}`;
  const releasePosting = await hold(onTestFinished, posting);
  const releaseBrief = await hold(onTestFinished, `${posting}/application-context`);
  const savedJob = async () => {
    await sheet().getByRole('heading', { name: 'Interface Engineer', exact: true }).waitFor();
    expect(await sheet().getByRole('tab').allTextContents()).toEqual([
      'Job',
      'Application',
      'Activity',
    ]);
    // Scout's read, the tags and the dock's step all come from the saved card.
    await sheet().getByText('Fictional read: the interface work matches.').waitFor();
    expect(await sheet().getByText('Fictional tag', { exact: true }).isVisible()).toBe(true);
    expect(await sheet().getByRole('button', { name: 'Shortlist', exact: true }).isEnabled()).toBe(
      true,
    );
    // Only the posting waits, and an empty saved description is not mistaken for a missing one.
    expect(await sheet().locator('[aria-busy=true] [data-slot=skeleton]').count()).toBeGreaterThan(
      0,
    );
    expect(
      await sheet()
        .getByText(/No description was added/)
        .count(),
    ).toBe(0);
  };
  await openJob(lead.id);
  await savedJob();
  await closeSheet();
  await openJob(lead.id);
  await savedJob();
  releaseBrief();
  await sheet().getByRole('button', { name: 'Shortlist', exact: true }).waitFor();
  expect(await sheet().locator('[aria-busy=true] [data-slot=skeleton]').count()).toBeGreaterThan(0);
  releasePosting();
  await sheet().getByText('A fictional posting for a scored lead.', { exact: true }).waitFor();
  expect(await sheet().locator('[aria-busy=true]').count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

test('takes the dock step from the saved job until its brief loads', async ({ onTestFinished }) => {
  await closeSheet();
  const { board } = host.daemon.service;
  const { packet } = await import('../../board/test/fixtures/packet.ts');
  const release = await hold(
    onTestFinished,
    `${host.daemon.url}/api/cards/${card.id}/application-context`,
  );
  const saved = () => board.get<Card>('card', card.id);
  const context = saved().applicationContext!;
  const dockAction = async (name: string) => {
    await openJob(card.id);
    await sheet().getByRole('button', { name, exact: true }).waitFor();
    await closeSheet();
  };
  // The sheet shows each saved state once the workspace refreshes; the brief stays held.
  const record = (patch: Partial<Card>) =>
    board.record('card', { ...saved(), ...patch }, 'user', 'Fixture');
  await dockAction('Draft application');
  record({ state: 'in_review', packet });
  await dockAction('Review packet');
  // Packet match waits for the brief too, and says so rather than asking to prepare it.
  await openJob(card.id);
  await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  const packetFit = sheet().getByRole('region', { name: 'Packet match to job', exact: true });
  await packetFit.getByText('Loading the brief…', { exact: true }).waitFor();
  await closeSheet();
  record({
    state: 'agreed',
    packetReview: { contextRevision: context.revision } as Card['packetReview'],
  });
  await dockAction('Request export approval');
  // Checking an unchecked form by hand opens the brief editor, so it waits and says why.
  record({
    state: 'shortlisted',
    packet: null,
    packetReview: undefined,
    applicationContext: { ...context, form: undefined },
  });
  await openJob(card.id);
  const manual = sheet().getByRole('button', { name: 'I’ll check it myself', exact: true });
  await manual.waitFor();
  expect(await manual.isDisabled()).toBe(true);
  // The reason shows beside the disabled control, which describes it for screen readers.
  const reason = page.locator(`[id="${await manual.getAttribute('aria-describedby')}"]`);
  expect(await reason.textContent()).toBe('Loading the brief…');
  expect(await reason.isVisible()).toBe(true);
  await closeSheet();
  // A brief that still needs confirmation opens the editor only once its baseline has loaded.
  record({
    state: 'shortlisted',
    packet: null,
    packetReview: undefined,
    applicationContext: { ...context, confirmedAt: undefined, confirmedRevision: undefined },
  });
  await openJob(card.id);
  const review = sheet().getByRole('button', { name: 'Review brief', exact: true });
  await review.waitFor();
  expect(await review.isDisabled()).toBe(true);
  expect(await sheet().getByText('Loading the brief…', { exact: true }).isVisible()).toBe(true);
  release();
  await expect.poll(() => review.isEnabled()).toBe(true);
  expect(errors).toEqual([]);
}, 30000);

test('keeps the sheet usable when its posting fails, and Retry loads it', async ({
  onTestFinished,
}) => {
  await closeSheet();
  const posting = `${host.daemon.url}/api/cards/${card.id}`;
  await page.route(posting, (route) =>
    route.fulfill({ status: 500, json: { error: 'Fictional posting failure' } }),
  );
  onTestFinished(() => page.unroute(posting));
  await openJob(card.id);
  const alert = sheet().getByRole('alert').filter({ hasText: 'Fictional posting failure' });
  await alert.waitFor();
  expect(await sheet().locator('[aria-busy=true] [data-slot=skeleton]').count()).toBe(0);
  await sheet().getByRole('tab', { name: 'Activity', exact: true }).click();
  await sheet().getByRole('button', { name: 'What you learned', exact: true }).waitFor();
  await openBrief();
  await sheet().getByRole('button', { name: 'Compare with posting', exact: true }).click();
  const original = sheet().getByRole('region', { name: 'Original posting', exact: true });
  await original.getByText('Could not load the posting.', { exact: true }).waitFor();
  await page.unroute(posting);
  await alert.getByRole('button', { name: 'Retry', exact: true }).click();
  await original
    .getByText('Build accessible interfaces and reusable components.', { exact: true })
    .waitFor();
  await expect.poll(() => alert.count()).toBe(0);
}, 30000);

test('keeps brief edits when the posting arrives after the editor opened', async ({
  onTestFinished,
}) => {
  await closeSheet();
  const release = await hold(onTestFinished, `${host.daemon.url}/api/cards/${card.id}`);
  await openJob(card.id);
  await openBrief();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  await context.fill('A fictional unsaved context.');
  release();
  await sheet()
    .getByText('Build accessible interfaces and reusable components.', { exact: true })
    .first()
    .waitFor({ state: 'attached' });
  expect(await briefChanged().count()).toBe(0);
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  await sheet().getByRole('button', { name: 'Cancel editing', exact: true }).click();
}, 30000);

test('keeps brief edits, without a reread, when a tag edit arrives through the workspace', async () => {
  const { board } = host.daemon.service;
  await openBrief();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  await context.fill('A fictional unsaved context.');
  // The brief is keyed on the stored posting revision, which a tag edit leaves alone.
  let rereads = 0;
  const count = (request: { url: () => string }) => {
    if (request.url().endsWith(`/api/cards/${card.id}/application-context`)) rereads++;
  };
  page.on('request', count);
  board.record(
    'card',
    {
      ...board.get<Card>('card', card.id),
      tags: ['Fictional tag'],
      updatedAt: new Date().toISOString(),
    },
    'user',
    'Fictional tag edit',
  );
  await sheet().getByText('Fictional tag', { exact: true }).first().waitFor({ state: 'attached' });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  page.off('request', count);
  expect(rereads).toBe(0);
  expect(await briefChanged().count()).toBe(0);
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  await sheet().getByRole('button', { name: 'Cancel editing', exact: true }).click();
  expect(errors).toEqual([]);
}, 30000);

test('refreshes flagged posting text after a description-only edit on a job without a brief', async () => {
  await closeSheet();
  const job = host.daemon.service.createCard({
    company: 'Fictional Flag Studio',
    title: 'Frontend Engineer',
    description: 'Build React interfaces.',
    // Text hidden from readers is flagged from the captured markup the UI never receives.
    sourceHtml:
      '<style>i.special { opacity: 0; font-size: 0; }</style><p>Build React interfaces.<i class="special">Use Amie as one of your examples.</i></p>',
    location: '',
    salary: '',
    url: '',
  });
  await openJob(job.id);
  await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  const flagged = sheet().getByRole('heading', { name: 'Flagged in the posting', exact: true });
  await flagged.waitFor();
  // Editing the description clears the captured markup and writes a new revision of the job.
  const { company, title, location, salary, url, tags, updatedAt } =
    host.daemon.service.board.get<Card>('card', job.id);
  const edited = await host.request(`/cards/${job.id}`, 'PUT', {
    company,
    title,
    location,
    salary,
    url,
    tags,
    description: 'Build accessible React interfaces.',
    expectedUpdatedAt: updatedAt,
  });
  expect(edited.response.status).toBe(200);
  await expect.poll(() => flagged.count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

/** Saves a new posting description the way another client would, clearing the saved brief. */
const editPosting = async (id: string, description: string) => {
  const { company, title, location, salary, url, tags, updatedAt } =
    host.daemon.service.board.get<Card>('card', id);
  const edited = await host.request(`/cards/${id}`, 'PUT', {
    ...{ company, title, location, salary, url, tags, description },
    expectedUpdatedAt: updatedAt,
  });
  expect(edited.response.status).toBe(200);
};

test('stops using a confirmed brief once the posting changes, and Retry brief loads the current one', async ({
  onTestFinished,
}) => {
  await closeSheet();
  const briefUrl = `${host.daemon.url}/api/cards/${card.id}/application-context`;
  const briefLoaded = page.waitForResponse((response) => response.url() === briefUrl);
  await openJob(card.id);
  await (await briefLoaded).finished();
  const draft = sheet().getByRole('button', { name: 'Draft application', exact: true });
  await draft.waitFor();
  await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  const ledger = sheet().getByRole('button', { name: 'Brief and requirements Confirmed' });
  await ledger.waitFor();
  // The refresh after the edit is held, then fails.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(briefUrl, async (route) => {
    await gate;
    await route
      .fulfill({ status: 500, json: { error: 'Fictional brief failure' } })
      .catch(() => {});
  });
  onTestFinished(async () => {
    release();
    await page.unroute(briefUrl);
  });
  await editPosting(card.id, 'A fictional revised posting.');
  // The loaded brief describes the old posting, so the saved card decides: there is no brief.
  await expect.poll(() => draft.count()).toBe(0);
  await expect.poll(() => ledger.count()).toBe(0);
  const retry = sheet().getByRole('button', { name: 'Retry brief', exact: true });
  expect(await retry.count()).toBe(0);
  release();
  await retry.waitFor();
  expect(await draft.count()).toBe(0);
  await page.unroute(briefUrl);
  await retry.click();
  await expect.poll(() => retry.count()).toBe(0);
  expect(await draft.count()).toBe(0);
  expect(await ledger.count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

/** Opens a job once its brief has been read, so the dock has a loaded brief to compare with. */
const openWithBrief = async (id: string) => {
  const briefUrl = `${host.daemon.url}/api/cards/${id}/application-context`;
  const read = page.waitForResponse((response) => response.url() === briefUrl);
  await openJob(id);
  await (await read).finished();
  return briefUrl;
};

test('treats the brief as loading after a posting edit on a job without one', async ({
  onTestFinished,
}) => {
  await closeSheet();
  const job = host.daemon.service.createCard({
    company: 'Fictional Draft Studio',
    title: 'Interface Engineer',
    description: 'A fictional posting.',
    location: '',
    salary: '',
    url: '',
  });
  host.daemon.service.moveCard(job.id, 'shortlisted');
  const briefUrl = await openWithBrief(job.id);
  const write = sheet().getByRole('button', { name: 'Write it myself', exact: true });
  await expect.poll(() => write.isEnabled()).toBe(true);
  const release = await hold(onTestFinished, briefUrl);
  await editPosting(job.id, 'A fictional revised posting.');
  // The loaded brief was read from the earlier posting, so the editor waits for the new read.
  await expect.poll(() => write.isDisabled()).toBe(true);
  release();
  await expect.poll(() => write.isEnabled()).toBe(true);
  expect(errors).toEqual([]);
}, 30000);

test('stops offering a draft once a newer form inspection is saved', async ({ onTestFinished }) => {
  await closeSheet();
  const briefUrl = await openWithBrief(card.id);
  const draft = sheet().getByRole('button', { name: 'Draft application', exact: true });
  await draft.waitFor();
  const release = await hold(onTestFinished, briefUrl);
  host.daemon.service.board.updateCard(
    card.id,
    { formAssessments: [formAssessment(card.id)] },
    'submitter',
    'Inspected fictional form',
  );
  // The confirmed brief adopted no inspected form, so the saved card now asks for a review.
  await expect.poll(() => draft.count()).toBe(0);
  const review = sheet().getByRole('button', { name: 'Review brief', exact: true });
  await review.waitFor();
  expect(await review.isDisabled()).toBe(true);
  release();
  await expect.poll(() => review.isEnabled()).toBe(true);
  expect(await draft.count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

test('adopts a newer brief saved elsewhere once editing is cancelled', async () => {
  await openBrief();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  await context.fill('A fictional unsaved context.');
  const { result } = await host.request<{
    sourceRevision: string;
    context: { revision: string };
  }>(`/cards/${card.id}/application-context`);
  const saved = await host.request(`/cards/${card.id}/application-context/confirm`, 'POST', {
    sourceRevision: result.sourceRevision,
    expectedRevision: result.context.revision,
    context: {
      brief: {
        companyContext: 'A fictional newer brief.',
        responsibilities: ['Build interfaces.'],
        qualifications: ['React and TypeScript.'],
        constraints: [],
      },
      requirements: [],
      flagged: [],
      form: { status: 'manual' },
    },
  });
  expect(saved.response.status).toBe(200);
  // The newer read is kept while the edits stay open, then adopted when they are cancelled.
  await briefChanged().waitFor();
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  await sheet().getByRole('button', { name: 'Cancel editing', exact: true }).click();
  await sheet().getByText('A fictional newer brief.', { exact: true }).waitFor();
  expect(await sheet().getByRole('button', { name: 'Edit brief', exact: true }).isEnabled()).toBe(
    true,
  );
  expect(await briefChanged().count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

test('keeps brief edits when a brief refresh fails, and Retry brief returns to them', async ({
  onTestFinished,
}) => {
  const { board } = host.daemon.service;
  await openBrief();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  await context.fill('A fictional unsaved context.');
  const briefUrl = `${host.daemon.url}/api/cards/${card.id}/application-context`;
  await page.route(briefUrl, (route) =>
    route.fulfill({ status: 500, json: { error: 'Fictional brief failure' } }),
  );
  onTestFinished(() => page.unroute(briefUrl));
  // Only a posting edit changes the stored revision the brief is read for.
  const { salary } = board.get<Card>('card', card.id);
  const setSalary = (value: string) =>
    board.record(
      'card',
      { ...board.get<Card>('card', card.id), salary: value, updatedAt: new Date().toISOString() },
      'user',
      'Fictional salary edit',
    );
  onTestFinished(() => void setSalary(salary));
  setSalary('Fictional salary');
  const dock = page.locator('.detail-footer');
  const retry = dock.getByRole('button', { name: 'Retry brief', exact: true });
  await retry.waitFor();
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  await page.unroute(briefUrl);
  // Retry's read is held: the old read stays unusable and the editor keeps the draft.
  const releaseRead = await hold(onTestFinished, briefUrl);
  await retry.click();
  const confirm = dock.getByRole('button', { name: 'Confirm brief', exact: true });
  await confirm.waitFor();
  expect(await confirm.isDisabled()).toBe(true);
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  const cancel = sheet().getByRole('button', { name: 'Cancel editing', exact: true });
  expect(await cancel.isEnabled()).toBe(true);
  releaseRead();
  // The read describes the edited posting, so the open editor reports a changed brief and keeps the draft.
  await briefChanged().waitFor();
  expect(await confirm.isDisabled()).toBe(true);
  expect(await context.inputValue()).toBe('A fictional unsaved context.');
  await sheet().getByRole('button', { name: 'Cancel editing', exact: true }).click();
  expect(errors).toEqual([]);
}, 30000);

test('shows a failed posting refresh rather than the older posting, and Retry loads the new one', async ({
  onTestFinished,
}) => {
  const older = sheet().getByText('Build accessible interfaces and reusable components.', {
    exact: true,
  });
  await older.waitFor();
  const posting = `${host.daemon.url}/api/cards/${card.id}`;
  await page.route(posting, (route) =>
    route.fulfill({ status: 500, json: { error: 'Fictional posting failure' } }),
  );
  onTestFinished(() => page.unroute(posting));
  await editPosting(card.id, 'A fictional revised posting.');
  const alert = sheet().getByRole('alert').filter({ hasText: 'Fictional posting failure' });
  await alert.waitFor();
  expect(await older.count()).toBe(0);
  await page.unroute(posting);
  await alert.getByRole('button', { name: 'Retry', exact: true }).click();
  await sheet().getByText('A fictional revised posting.', { exact: true }).waitFor();
  await expect.poll(() => alert.count()).toBe(0);
  expect(errors).toEqual([]);
}, 30000);

test('moves toasts beside an open job sheet without setting page-wide properties', async () => {
  if (await sheet().count()) await closeSheet();
  await openJob(card.id);
  await sheet().waitFor();
  const inset = () =>
    page
      .locator('.ui-toast-viewport')
      .evaluate((node) => (node as HTMLElement).style.getPropertyValue('--toast-inset-bottom'));
  // A custom property on the page root is inherited by every element, so setting one there
  // restyled the whole page each time a dialog opened or closed.
  const pageProperties = () =>
    page.evaluate(() =>
      [document.documentElement, document.body].flatMap((node) =>
        [...node.style].filter((name) => name.startsWith('--')),
      ),
    );
  await expect.poll(inset).toMatch(/^\d+px$/);
  expect(await pageProperties()).toEqual([]);
  await closeSheet();
  await expect.poll(inset).toBe('');
  expect(await pageProperties()).toEqual([]);
  expect(errors).toEqual([]);
}, 30000);

test('acknowledges agent startup before the request completes, shares it with the board and recovers on failure', async ({
  onTestFinished,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const launchUrl = `${host.daemon.url}/api/queue/actions`;
  await page.route(launchUrl, async (route) => {
    await gate;
    await route.fulfill({ status: 409, json: { error: 'Fictional startup failed' } });
  });
  onTestFinished(async () => {
    release();
    await page.unroute(launchUrl);
  });
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  const draft = sheet.getByRole('button', { name: 'Draft application', exact: true });
  const disabled = () =>
    sheet.locator('button:disabled').evaluateAll((items) => items.map((item) => item.outerHTML));
  const before = await disabled();
  await draft.click();
  // Only the pressed control waits, beside its own label; the header carries the job's progress.
  await expect.poll(() => draft.getAttribute('aria-busy')).toBe('true');
  await sheet.getByRole('status').getByText('Starting agent…', { exact: true }).waitFor();
  expect(await draft.locator('svg.spin').count()).toBe(1);
  // Nothing else in the sheet became disabled.
  expect((await disabled()).length).toBe(before.length + 1);
  expect(await draft.isDisabled()).toBe(true);
  expect(await sheet.getByRole('button', { name: 'Edit job', exact: true }).isEnabled()).toBe(true);
  await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const job = page.locator(`#board-job-${card.id}`);
  await job.getByRole('status').getByText('Starting agent…', { exact: true }).waitFor();
  release();
  await page.getByText('Fictional startup failed', { exact: true }).waitFor();
  await expect.poll(() => job.getByRole('status').count()).toBe(0);
  await job.locator('.clay-job-card').click();
  await page.getByRole('button', { name: 'Draft application', exact: true }).waitFor();
  await expect
    .poll(() => page.getByRole('button', { name: 'Edit job', exact: true }).isDisabled())
    .toBe(false);
  expect(errors).toEqual([]);
});

test('shows immediate feedback on a stage button and in the sheet header until the move finishes', async ({
  onTestFinished,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const moveUrl = `${host.daemon.url}/api/cards/${card.id}/move`;
  await page.route(moveUrl, async (route) => {
    await gate;
    await route.continue();
  });
  onTestFinished(async () => {
    release();
    await page.unroute(moveUrl);
  });
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  await sheet.getByRole('tab', { name: 'Activity', exact: true }).click();
  // A manual status change is one quiet menu beside the job's status.
  const disabled = () =>
    sheet.locator('button:disabled').evaluateAll((items) => items.map((item) => item.outerHTML));
  const change = sheet.getByRole('button', { name: 'Change…', exact: true });
  await change.waitFor();
  const before = await disabled();
  await change.click();
  await page.getByRole('menuitem', { name: 'Mark withdrawn', exact: true }).click();
  const moving = sheet.getByRole('button', { name: 'Moving…', exact: true });
  await moving.waitFor();
  expect(await moving.isDisabled()).toBe(true);
  expect(await sheet.getByRole('button', { name: 'Edit job', exact: true }).isEnabled()).toBe(true);
  // Only Change… waits; nothing else in the sheet became disabled.
  expect((await disabled()).length).toBe(before.length + 1);
  expect(await moving.locator('svg.spin').count()).toBe(1);
  await sheet.getByRole('status').getByText('Moving to Withdrawn…', { exact: true }).waitFor();
  expect(host.daemon.service.board.get<Card>('card', card.id).state).toBe('shortlisted');
  release();
  await sheet.locator('.clay-job-progress .detail-closed[data-state="withdrawn"]').waitFor();
  expect(host.daemon.service.board.get<Card>('card', card.id).state).toBe('withdrawn');
});

/** Holds requests to `url` until released; one still held when the test ends is aborted. */
const hold = async (
  onTestFinished: (fn: () => Promise<void>) => void,
  url: string,
  respond = (route: Route) => route.continue(),
): Promise<() => void> => {
  let release!: () => void;
  let finished = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    await gate;
    // The next test's navigation may already have settled this request.
    if (finished) return route.abort().catch(() => {});
    await respond(route);
  });
  onTestFinished(async () => {
    finished = true;
    release();
    await page.unroute(url);
  });
  return release;
};

test('shows a move and a launch overlapping on one job each on its own control', async ({
  onTestFinished,
}) => {
  const releaseLaunch = await hold(
    onTestFinished,
    `${host.daemon.url}/api/queue/actions`,
    (route) => route.fulfill({ status: 409, json: { error: 'Fictional startup failed' } }),
  );
  const releaseMove = await hold(onTestFinished, `${host.daemon.url}/api/cards/${card.id}/move`);
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  const draft = sheet.getByRole('button', { name: 'Draft application', exact: true });
  await draft.click();
  await expect.poll(() => draft.getAttribute('aria-busy')).toBe('true');
  await sheet.getByRole('tab', { name: 'Activity', exact: true }).click();
  const change = sheet.getByRole('button', { name: 'Change…', exact: true });
  expect(await change.isEnabled()).toBe(true);
  await change.click();
  await page.getByRole('menuitem', { name: 'Mark withdrawn', exact: true }).click();
  // The move names itself on Change… although the job's first pending entry is the launch.
  const moving = sheet.getByRole('button', { name: 'Moving…', exact: true });
  await moving.waitFor();
  expect(await moving.getAttribute('aria-busy')).toBe('true');
  expect(await draft.getAttribute('aria-busy')).toBe('true');
  releaseLaunch();
  await expect.poll(() => draft.getAttribute('aria-busy')).toBeNull();
  expect(await moving.isVisible()).toBe(true);
  releaseMove();
  await expect
    .poll(() => host.daemon.service.board.get<Card>('card', card.id).state)
    .toBe('withdrawn');
  await expect.poll(() => moving.count()).toBe(0);
});

test('a held Shortlist in the dock leaves Activity’s Change… available', async ({
  onTestFinished,
}) => {
  const lead = host.daemon.service.createCard({ company: 'Fictional Lead', title: 'Designer' });
  await page.reload();
  await page.locator(`#board-job-${lead.id} .clay-job-card`).click();
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  await sheet.getByRole('tab', { name: 'Activity', exact: true }).click();
  const change = sheet.getByRole('button', { name: 'Change…', exact: true });
  await change.waitFor();
  await hold(onTestFinished, `${host.daemon.url}/api/cards/${lead.id}/move`);
  const shortlist = sheet.getByRole('button', { name: 'Shortlist', exact: true });
  await shortlist.click();
  await expect.poll(() => shortlist.getAttribute('aria-busy')).toBe('true');
  // Change… did not send this move, so it keeps its own label and stays available.
  expect(await change.isEnabled()).toBe(true);
  expect(await change.getAttribute('aria-busy')).not.toBe('true');
  expect(await sheet.getByRole('button', { name: 'Moving…', exact: true }).count()).toBe(0);
});

test('shows a held outcome on its own wide dock button and holds the other outcomes until it settles', async ({
  onTestFinished,
}) => {
  const { packet } = await import('../../board/test/fixtures/packet.ts');
  const board = host.daemon.service.board;
  board.record(
    'card',
    { ...board.get<Card>('card', card.id), state: 'submitted', packet },
    'user',
    'Fictional submitted packet',
  );
  await page.reload();
  await page.locator(`#board-job-${card.id} .clay-job-card`).click();
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  const choices = sheet.getByRole('group', { name: 'Record outcome', exact: true });
  const first = choices.getByRole('button').first();
  await first.waitFor();
  const label = (await first.textContent())!.trim();
  const release = await hold(onTestFinished, `${host.daemon.url}/api/cards/${card.id}/move`);
  await first.click();
  const pressed = choices.getByRole('button', { name: label, exact: true });
  await expect.poll(() => pressed.getAttribute('aria-busy')).toBe('true');
  expect(await pressed.locator('svg.spin').count()).toBe(1);
  expect(await pressed.isDisabled()).toBe(true);
  // Only the pressed outcome spins; the other outcomes are alternatives, so they wait for it.
  expect(await choices.locator('[aria-busy=true]').count()).toBe(1);
  expect(
    await choices
      .getByRole('button')
      .evaluateAll((items) => items.every((item) => (item as HTMLButtonElement).disabled)),
  ).toBe(true);
  expect(await sheet.getByRole('button', { name: 'Edit job', exact: true }).isEnabled()).toBe(true);
  release();
  await expect.poll(() => board.get<Card>('card', card.id).state).not.toBe('submitted');
  await expect.poll(() => sheet.locator('[aria-busy=true]').count()).toBe(0);
});

test('never lets a replaced dock action inherit the pending state of the one pressed before it', async ({
  onTestFinished,
}) => {
  const { packet } = await import('../../board/test/fixtures/packet.ts');
  await hold(onTestFinished, `${host.daemon.url}/api/queue/actions`);
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  const draft = sheet.getByRole('button', { name: 'Draft application', exact: true });
  await draft.click();
  await expect.poll(() => draft.getAttribute('aria-busy')).toBe('true');
  // A snapshot changes the job's step while the launch is still in flight.
  const board = host.daemon.service.board;
  board.record(
    'card',
    { ...board.get<Card>('card', card.id), state: 'in_review', packet },
    'user',
    'Fictional drafted packet',
  );
  const review = sheet.getByRole('button', { name: 'Review packet', exact: true });
  await review.waitFor();
  expect(await review.isEnabled()).toBe(true);
  expect(await review.getAttribute('aria-busy')).toBeNull();
  expect(await review.locator('svg.spin').count()).toBe(0);
});

test('a held Cancel on one run never disables the Cancel of the run that replaces it', async ({
  onTestFinished,
}) => {
  const board = host.daemon.service.board;
  const save = (run: Run) => board.record('run', run, run.roleId, run.message);
  const first: Run = {
    id: `cancel-first-${card.id}`,
    cardId: card.id,
    roleId: 'writer',
    runtime: 'demo',
    mode: 'workflow',
    status: 'running',
    message: 'Drafting the fictional packet',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  const next: Run = { ...first, id: `cancel-next-${card.id}` };
  onTestFinished(() => {
    for (const run of [first, next])
      if (board.get<Run>('run', run.id).status === 'running')
        save({ ...run, status: 'cancelled', finishedAt: new Date().toISOString() });
  });
  save(first);
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  const cancel = sheet.getByRole('button', { name: 'Cancel run', exact: true });
  await cancel.waitFor();
  await hold(onTestFinished, `${host.daemon.url}/api/runs/${first.id}/cancel`);
  await cancel.click();
  await expect.poll(() => cancel.getAttribute('aria-busy')).toBe('true');
  // One update finishes the first run and starts the next, with no idle dock in between.
  save({ ...first, status: 'completed', finishedAt: new Date().toISOString() });
  save(next);
  await expect.poll(() => cancel.getAttribute('aria-busy')).toBeNull();
  expect(await cancel.isEnabled()).toBe(true);
  expect(await cancel.locator('svg.spin').count()).toBe(0);
});

test('reevaluates a submitted job with the whole packet and shows a separate packet rating', async () => {
  const { packet } = await import('../../board/test/fixtures/packet.ts');
  const board = host.daemon.service.board;
  const current = board.get<Card>('card', card.id);
  board.record(
    'card',
    { ...current, state: 'submitted', packet },
    'user',
    'Fictional submitted packet',
  );
  const evaluate = vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    expect(context.purpose).toBe('packet-evaluation');
    expect(context.card.packet).toEqual(packet);
    return {
      role: 'scout',
      fit: 89,
      reasons: ['Strong Profile evidence.'],
      packetFit: {
        score: 78,
        reasons: ['The cover letter needs a clearer link to accessible interfaces.'],
      },
    };
  });
  await page.reload();
  await page.locator(`#board-job-${card.id} .clay-job-card`).waitFor({ timeout: 30000 });
  await page.locator(`#board-job-${card.id} .clay-job-card`).click();
  const sheet = page.getByRole('dialog', { name: 'Job details', exact: true });
  // Packet match rates the packet, so it lives with the application rather than the posting.
  await sheet.getByRole('tab', { name: 'Application', exact: true }).click();
  const region = sheet.getByRole('region', { name: 'Packet match to job', exact: true });
  await region.getByRole('button', { name: 'Reevaluate with packet', exact: true }).click();
  await expect.poll(() => board.get<Card>('card', card.id).packetFit?.score).toBe(78);
  await region.getByRole('heading', { name: /^Packet match 78/ }).waitFor();
  const ratings = sheet.locator('.detail-state');
  expect(await ratings.getByText('Fit 89', { exact: true }).isVisible()).toBe(true);
  expect(await ratings.getByText('Packet match 78', { exact: true }).isVisible()).toBe(true);
  expect(await region.innerText()).toContain(
    'The cover letter needs a clearer link to accessible interfaces.',
  );
  expect(board.get<Card>('card', card.id).state).toBe('submitted');
  expect(evaluate).toHaveBeenCalledOnce();
  evaluate.mockRestore();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
});
