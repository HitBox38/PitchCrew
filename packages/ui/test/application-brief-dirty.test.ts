import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { jobSourceRevision, saveApplicationContext } from '../../board/src/index.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';
import type { Card, Run, UserInputRequest } from '@pitchcrew/core';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let card: Card;
const errors: string[] = [];

beforeAll(async () => {
  host = await setup();
  host.daemon.service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  browser = await chromium.launch({ headless: true });
}, 60000);

beforeEach(async () => {
  errors.length = 0;
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  card = host.daemon.service.createCard({
    company: 'JOIN',
    title: 'Fictional Frontend Engineer',
    url: 'https://example.com/apply',
    description: 'Build fictional interfaces.',
  });
  card = saveApplicationContext(
    host.daemon.service.board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: {
        companyContext: 'Fictional employer context.',
        responsibilities: ['Build interfaces.', 'Test interfaces.'],
        qualifications: ['React and TypeScript.'],
        constraints: [],
      },
      requirements: [
        {
          id: 'motivation',
          question: 'Why this role?',
          required: false,
          personal: true,
          answer: '',
        },
      ],
      flagged: [],
    },
    false,
  );
  // Confirmation becomes a decision after shortlisting; leads can check fit first.
  host.daemon.service.moveCard(card.id, 'shortlisted');
  await page.goto(`${host.daemon.url}/inbox?decision=brief-${card.id}`);
  await page.getByRole('heading', { name: 'Confirm the JOIN brief', exact: true }).waitFor();
  // The job links a form nobody has checked, so the decision names that first step.
  await page.getByRole('button', { name: 'Check form and confirm', exact: true }).click();
  await page.getByRole('button', { name: 'Edit brief', exact: true }).click();
  await page.getByRole('textbox', { name: 'Company context', exact: true }).waitFor();
}, 30000);

afterEach(async () => {
  await page?.close();
});

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

const sheet = () => page.getByRole('dialog', { name: 'Job details', exact: true });
const discard = () => page.getByRole('dialog', { name: 'Discard unsaved changes?', exact: true });
const closeUnchanged = async () => {
  await page.keyboard.press('Escape');
  await expect.poll(() => sheet().count()).toBe(0);
  expect(await discard().count()).toBe(0);
  expect(errors).toEqual([]);
};

test('Decisions opens and closes an unchanged, asynchronously loaded brief without a warning', async () => {
  expect(await sheet().getByRole('textbox', { name: 'Company context' }).inputValue()).toBe(
    'Fictional employer context.',
  );
  await closeUnchanged();
});

test('protects actual edits and closes without warning after reverting to the saved value', async () => {
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  const original = await context.inputValue();
  await context.fill('An unsaved change.');
  await page.keyboard.press('Escape');
  await discard().waitFor();
  await discard().getByRole('button', { name: 'Keep editing', exact: true }).click();
  expect(await context.inputValue()).toBe('An unsaved change.');
  await context.fill(original);
  await closeUnchanged();
});

test('compares normalized list values and restores the baseline on cancel', async () => {
  const responsibilities = sheet().getByRole('textbox', {
    name: 'Responsibilities One item per line',
  });
  await responsibilities.fill('  Build interfaces.  \nTest interfaces.\n');
  expect(await sheet().getByRole('button', { name: 'Edit job', exact: true }).isEnabled()).toBe(
    true,
  );
  await responsibilities.fill('Changed responsibility.');
  await sheet().getByRole('button', { name: 'Cancel editing', exact: true }).click();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  expect(await responsibilities.inputValue()).toBe('Build interfaces.\nTest interfaces.');
  await closeUnchanged();
});

test('protects requirement and manual form changes, then clears dirty state after saving', async () => {
  const answer = sheet().getByRole('textbox', { name: 'Your answer', exact: true });
  await answer.fill('A fictional reason.');
  await page.keyboard.press('Escape');
  await discard().waitFor();
  await discard().getByRole('button', { name: 'Keep editing', exact: true }).click();
  await answer.fill('');
  const manual = sheet().getByRole('checkbox', { name: /I’ll check the form’s required fields/ });
  await manual.check();
  await page.keyboard.press('Escape');
  await discard().waitFor();
  await discard().getByRole('button', { name: 'Keep editing', exact: true }).click();
  await manual.uncheck();
  expect(await sheet().getByRole('button', { name: 'Edit job', exact: true }).isEnabled()).toBe(
    true,
  );
  await manual.check();
  await answer.fill('A fictional reason.');
  const context = sheet().getByRole('textbox', { name: 'Company context', exact: true });
  await context.fill('  Saved employer context.  ');
  await sheet()
    .locator('.detail-footer')
    .getByRole('button', { name: 'Confirm brief', exact: true })
    .click();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).waitFor();
  const saved = host.daemon.service.board.get<Card>('card', card.id).applicationContext!;
  expect(saved.confirmedAt).toBeTruthy();
  expect(saved.requirements[0]!.answer).toBe('A fictional reason.');
  expect(saved.form).toEqual({ status: 'manual' });
  expect(saved.brief.companyContext).toBe('Saved employer context.');
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).click();
  expect(await answer.inputValue()).toBe('A fictional reason.');
  expect(await context.inputValue()).toBe('Saved employer context.');
  await context.fill('Fictional employer context.');
  await page.keyboard.press('Escape');
  await discard().waitFor();
  await discard().getByRole('button', { name: 'Keep editing', exact: true }).click();
  await context.fill('Saved employer context.');
  await closeUnchanged();
});

test('can confirm the brief while an agent question is still open', async () => {
  const service = host.daemon.service;
  const thread = service.createConversation({
    title: 'Brief review',
    participants: ['writer'],
    cardId: card.id,
  });
  const run = {
    id: `brief-run-${card.id}`,
    cardId: card.id,
    threadId: thread.id,
    roleId: 'writer',
    runtime: 'demo',
    mode: 'chat',
    status: 'waiting',
    message: 'Waiting for your answer',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  } satisfies Run;
  const question = {
    id: `brief-question-${card.id}`,
    runId: run.id,
    roleId: run.roleId,
    cardId: card.id,
    threadId: thread.id,
    sourceThreadId: thread.id,
    messageId: `question-message-${card.id}`,
    question: 'Is there anything else I should know about this job?',
    continuationNotes: '',
    options: [],
    multiSelect: false,
    reason: '',
    status: 'pending',
    createdAt: run.startedAt,
  } satisfies UserInputRequest;
  service.board.record('run', run, run.roleId, run.message);
  service.board.record('user_input', question, run.roleId, 'Asked about the brief');

  await page.goto(`${host.daemon.url}/chat/${thread.id}`);
  await page.getByRole('button', { name: 'Job', exact: true }).click();
  const dock = sheet().locator('.detail-footer');
  await dock.getByRole('button', { name: 'Answer here', exact: true }).waitFor();
  await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  await sheet().getByRole('button', { name: 'Edit brief', exact: true }).waitFor();
  expect(await dock.getByRole('button', { name: /^Confirm brief/ }).count()).toBe(0);
  await sheet().getByRole('tab', { name: 'Job', exact: true }).click();
  const review = dock.getByRole('button', { name: 'Review brief', exact: true });
  expect(await review.count()).toBe(0);

  service.board.updateCard(
    card.id,
    { formAssessments: [formAssessment(card.id)] },
    'submitter',
    'Inspected fictional form',
  );
  await review.click();
  await sheet().getByRole('textbox', { name: 'Company context', exact: true }).waitFor();
  const confirm = dock.getByRole('button', { name: 'Confirm brief', exact: true });
  expect(await confirm.isEnabled()).toBe(true);
  await dock.getByRole('button', { name: 'Answer here', exact: true }).click();
  const answer = dock.getByRole('textbox');
  await answer.fill('An unsent answer.');
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route('**/application-context/confirm', async (route) => {
    await saveGate;
    await route.continue();
  });
  try {
    await confirm.click();
    const continuationVisible = await dock
      .getByText('Writer continues after you answer.', { exact: true })
      .isVisible();
    const busyButtons = await dock.locator('button[aria-busy="true"]').allTextContents();
    await sheet().getByRole('tab', { name: 'Job', exact: true }).click();
    expect({
      continuationVisible,
      busyButtons,
      reviewBusy: await review.getAttribute('aria-busy'),
    }).toEqual({ continuationVisible: true, busyButtons: ['Confirm brief'], reviewBusy: null });
    await sheet().getByRole('tab', { name: 'Application', exact: true }).click();
  } finally {
    releaseSave();
  }

  await expect
    .poll(() => service.board.get<Card>('card', card.id).applicationContext?.confirmedAt)
    .toBeTruthy();
  expect(service.board.get<Card>('card', card.id).applicationContext?.form?.status).toBe(
    'inspected',
  );
  await dock
    .getByRole('button', { name: /^(Confirm brief|Saving job…)$/ })
    .waitFor({ state: 'hidden' });
  expect(service.board.get<UserInputRequest>('user_input', question.id).status).toBe('pending');
  expect(await answer.inputValue()).toBe('An unsent answer.');
});
