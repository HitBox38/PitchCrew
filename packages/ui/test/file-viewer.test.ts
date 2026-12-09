import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Card, Run } from '@pitchcrew/core';
import { setup, cleanup, confirmFixtureApplication, finish } from './helpers/daemon.ts';
let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
const errors: string[] = [];

beforeAll(async () => {
  host = await setup();
  await host.request('/profile', 'PUT', {
    name: 'profile.md',
    content: '# Example Candidate\n\n- Built React interfaces.\n',
  });
  const { result: card } = await host.request<Card>('/cards', 'POST', {
    company: 'Juniper Fixture',
    title: 'React Engineer',
    description: 'Build React interfaces.',
    url: 'https://example.com/fictional-application',
  });
  await confirmFixtureApplication(host.request, card.id);
  await host.request(`/cards/${card.id}/move`, 'POST', { state: 'shortlisted' });
  for (const roleId of ['writer', 'reviewer']) {
    const { result: run } = await host.request<Run>(`/cards/${card.id}/run`, 'POST', { roleId });
    await finish(host.request, run.id);
  }
  await host.request(`/cards/${card.id}/approval`, 'POST', { formats: ['pdf', 'docx'] });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${host.daemon.url}/inbox`);
  await page.getByRole('button', { name: 'Set up later', exact: true }).click();
  await page
    .getByRole('heading', { name: 'Approve the Juniper Fixture packet', exact: true })
    .waitFor({ timeout: 30000 });
}, 90000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
});

const open = async (name: string, kind: string) => {
  await page
    .getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')} ${kind}`) })
    .click();
  const dialog = page.getByRole('dialog', { name, exact: true });
  await dialog.waitFor();
  return dialog;
};

/** The zoom button's percentage as a number. */
const shown = async (dialog: ReturnType<Page['getByRole']>) =>
  Number((await dialog.getByRole('button', { name: /^Zoom, / }).textContent())!.slice(0, -1));
/** A Letter page is 8.5in: 816 CSS pixels at its printed size. */
const letter = 816;

test('shows the zoom on screen, fits PDFs automatically and resets to printed size', async () => {
  const dialog = await open('Example_Candidate_CV.pdf', 'PDF');
  await dialog.locator('.file-pdf-page canvas').waitFor();
  const sheet = () => dialog.locator('.file-pdf-page').evaluate((node) => node.clientWidth);
  // Automatic fits the width but never enlarges a portrait page past 125% of its printed size,
  // and the percentage shown is the page's real size.
  await expect.poll(() => shown(dialog)).toBeGreaterThan(50);
  const automatic = await shown(dialog);
  expect(automatic).toBeLessThanOrEqual(125);
  expect(Math.abs((await sheet()) - (letter * automatic) / 100)).toBeLessThan(letter * 0.01);
  // A one-page PDF needs no page navigation; its facts say how long it is.
  expect(await dialog.locator('.file-page-pill').count()).toBe(0);
  expect(await dialog.locator('.file-toolbar-facts').innerText()).toBe('PDF · 1 page');
  await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(() => shown(dialog)).toBeGreaterThan(automatic);
  await dialog.getByRole('button', { name: /^Zoom, / }).click();
  await page.getByRole('menuitem', { name: /^Reset zoom/ }).click();
  await expect.poll(() => shown(dialog)).toBe(100);
  await expect.poll(sheet).toBe(letter);
  await dialog.getByRole('button', { name: /^Zoom, / }).click();
  await page.getByRole('menuitemradio', { name: 'Fit width', exact: true }).click();
  const tray = await dialog.locator('.file-view-body').evaluate((node) => node.clientWidth);
  await expect.poll(sheet).toBeGreaterThan(tray - 80);
  expect(await sheet()).toBeLessThanOrEqual(tray);
  await dialog.getByRole('button', { name: 'Close viewer', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
});

test('closes a menu, then Find, then the viewer on Escape, returning focus to Find', async () => {
  const dialog = await open('Example_Candidate_CV.md', 'Markdown');
  // Viewer shortcuts belong to the dialog, so wait for it to take focus as a reader would.
  await expect
    .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press('ControlOrMeta+f');
  await dialog.getByRole('textbox', { name: 'Find in document' }).fill('React');
  expect(await dialog.locator('.file-findbar-scope').textContent()).toBe('Rendered');
  await expect.poll(() => dialog.locator('.file-findbar output').textContent()).toBe('1 of 2');
  await dialog.getByRole('button', { name: 'More file controls', exact: true }).click();
  await page.getByRole('menu').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  expect(await dialog.locator('.file-findbar').count()).toBe(1);
  await dialog.getByRole('textbox', { name: 'Find in document' }).focus();
  await page.keyboard.press('Escape');
  expect(await dialog.locator('.file-findbar').count()).toBe(0);
  // Highlights only show while Find is open.
  expect(await page.evaluate(() => CSS.highlights.get('file-matches')?.size ?? 0)).toBe(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
    .toBe('Find');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  expect(errors).toEqual([]);
});

test('keeps Find and zoom when the reader re-selects the open file or zooms mid-search', async () => {
  const dialog = await open('Example_Candidate_CV.pdf', 'PDF');
  await dialog.locator('.file-pdf-page canvas').waitFor();
  await dialog.getByRole('button', { name: 'Find', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Find in document' }).fill('React');
  await expect.poll(() => dialog.locator('.file-findbar output').textContent()).toBe('1 of 2');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect.poll(() => dialog.locator('.file-findbar output').textContent()).toBe('2 of 2');
  const zoom = await dialog.getByRole('button', { name: /^Zoom, / }).textContent();
  await dialog
    .getByRole('navigation', { name: 'Attachments' })
    // The name also carries file notes, such as a font note where Arial is not installed.
    .getByRole('button', { name: /^Example_Candidate_CV\.pdf\b/ })
    .click();
  expect(await dialog.locator('.file-findbar output').textContent()).toBe('2 of 2');
  expect(await dialog.getByRole('button', { name: /^Zoom, / }).textContent()).toBe(zoom);
  // Zoom swaps every text layer; the reader stays on the match they chose.
  await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(400);
  await expect.poll(() => dialog.locator('.file-findbar output').textContent()).toBe('2 of 2');
  await dialog.getByRole('button', { name: 'Close viewer', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
});
