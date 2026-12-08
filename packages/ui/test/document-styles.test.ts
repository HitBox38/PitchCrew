import { chromium, type Browser } from 'playwright';
import { afterEach, expect, test } from 'vitest';
import { cardInput, type Card } from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { cleanup, setup } from './helpers/daemon.ts';

let browser: Browser | undefined;
afterEach(async () => {
  await browser?.close();
  await cleanup();
});

test('a job compares fictional PDF styles before previewing and saving a style with the draft', async () => {
  const { daemon } = await setup();
  const { board } = daemon.service;
  const card = board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  const writerChat = daemon.service.createConversation({
    title: 'First application draft',
    participants: ['writer'],
    cardId: card.id,
  });
  const otherChat = daemon.service.createConversation({
    title: 'Application notes',
    participants: ['writer'],
    cardId: card.id,
  });
  board.record(
    'card',
    {
      ...card,
      state: 'agreed',
      packet,
      documentStyleOffer: {
        roleId: 'writer',
        createdAt: new Date().toISOString(),
        threadId: writerChat.id,
      },
    },
    'writer',
    'Fictional first draft',
  );
  reviewFixturePacket(board, card.id);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const content: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/document-preview')) content.push(request.postDataJSON().content);
  });
  await page.goto(`${daemon.url}/chat/${otherChat.id}`);
  await page.locator('.chat-heading').getByText(otherChat.title).waitFor();
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
  const compare = page.getByRole('button', { name: 'Compare PDF styles', exact: true });
  expect(await compare.count()).toBe(0);
  await page.goto(`${daemon.url}/chat/${writerChat.id}`);
  await compare.click();
  const dialog = page.getByRole('dialog', { name: 'Compare PDF styles' });
  await dialog.getByText('Fictional sample', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Open Compact sans-serif PDF' }).waitFor();
  await dialog.getByRole('button', { name: 'Open Roomy serif PDF' }).waitFor();
  expect(content).toEqual(['sample', 'sample']);
  await dialog.getByRole('button', { name: 'Roomy serif', exact: true }).click();
  await dialog.getByRole('button', { name: 'Preview with my draft', exact: true }).click();
  await dialog.getByText('Current application draft', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Open Roomy serif PDF' }).waitFor();
  expect(content).toEqual(['sample', 'sample', 'draft']);
  await dialog.getByRole('button', { name: 'Use for this job', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await compare.waitFor({ state: 'hidden' });
  expect(board.get<Card>('card', card.id).documentStyle?.style).toBe('roomy');

  await page.goto(`${daemon.url}/pipeline`);
  await page.locator(`#board-job-${card.id} .clay-job-card`).click();
  await page.getByRole('tab', { name: 'Application', exact: true }).click();
  if (!(await compare.isVisible())) await page.getByRole('button', { name: /^Documents/ }).click();
  await compare.waitFor();
}, 45000);
