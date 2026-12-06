import type { ChatRequest, UserInputRequest } from '@pitchcrew/core';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { heldTurns } from '../../orchestrator/test/helpers/held-turns.ts';
import { waitForSnapshot } from '../../orchestrator/test/helpers/daemon.ts';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
let question: UserInputRequest;
let siblingUrl: string;
let turns: ReturnType<typeof heldTurns>;

beforeAll(async () => {
  host = await setup();
  turns = heldTurns();
  const { service } = host.daemon;
  const card = service.createCard({ company: 'Fictional Metrics', title: 'Frontend Engineer' });
  const thread = service.createConversation({
    title: 'Role research',
    participants: ['scout'],
    cardId: card.id,
  });
  const sibling = service.createConversation({
    title: 'Application notes',
    participants: ['scout'],
    cardId: card.id,
  });
  service.board.record('conversation', { ...sibling, parentId: thread.id }, 'user', 'Related chat');
  await host.request(`/conversations/${thread.id}/messages`, 'POST', {
    content: 'Check whether this job fits.',
  });
  await vi.waitFor(() => expect(turns).toHaveLength(1), { timeout: 5000 });
  const result = await service.agentCall(turns[0].token, 'ask_user', {
    question: 'Which office works for you?',
  });
  question = result.question as UserInputRequest;
  await waitForSnapshot(host.request, (snapshot) =>
    snapshot.runs.some((run) => run.id === question.runId && run.status === 'waiting'),
  );
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  siblingUrl = `${host.daemon.url}/chat/${sibling.id}`;
  await page.goto(`${host.daemon.url}/chat/${thread.id}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.chat-heading').waitFor();
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 60000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('routes a job chat reply to the pending answer and resumes the asking Scout', async () => {
  const { board } = host.daemon.service;
  const answerAction = page.getByRole('button', { name: 'Answer pending question', exact: true });
  const queue = page.getByRole('button', { name: 'Queue message for after your answer' });
  const composer = page.getByRole('textbox', { name: 'Message Scout' });
  const answer = page.locator(`#answer-${question.id}`);
  await page.getByRole('button', { name: 'Write a message for later' }).click();
  await composer.fill('The downtown office.');
  expect(await queue.textContent()).toBe('Queue');
  await answerAction.click();
  await expect
    .poll(() => answer.evaluate((element) => document.activeElement === element))
    .toBe(true);
  expect(await composer.textContent()).toBe('The downtown office.');
  expect(board.get<UserInputRequest>('user_input', question.id).status).toBe('pending');

  await page.getByRole('button', { name: 'Application notes', exact: true }).click();
  await page.waitForURL(siblingUrl);
  await composer.fill('Check the commute later.');
  await queue.click();
  await expect
    .poll(
      () =>
        board
          .list<ChatRequest>('chat_request')
          .find((request) => request.content === 'Check the commute later.')?.deliveries[0].status,
    )
    .toBe('queued');
  await page
    .getByRole('region', { name: 'Queued messages' })
    .getByText('After your answer')
    .waitFor();
  expect(turns).toHaveLength(1);
  await answerAction.click();
  await page.waitForURL(`**/chat/${question.threadId}`);
  await expect
    .poll(() => answer.evaluate((element) => document.activeElement === element))
    .toBe(true);
  expect(await composer.textContent()).toBe('The downtown office.');
  await page.keyboard.insertText('The downtown office.');
  await page.getByRole('button', { name: 'Answer and continue', exact: true }).click();
  await expect.poll(() => turns.length).toBe(2);
  expect(turns[1].context.request).toContain('Answer: The downtown office.');
  turns[1].complete();
  await expect.poll(() => turns.length).toBe(3);
  expect(turns[2].context.request).toContain('Check the commute later.');
  turns[2].complete();
  expect(board.get<UserInputRequest>('user_input', question.id)).toMatchObject({
    status: 'answered',
    answer: { text: 'The downtown office.' },
  });
});
