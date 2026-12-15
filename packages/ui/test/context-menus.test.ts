import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { editorSelection, editorValue } from './helpers/markdown-editor.ts';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { setup, cleanup } from './helpers/daemon.ts';
import { viewTitles } from '../src/AppSidebar/constants.ts';
import { viewPaths } from '../src/navigation.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
const errors: string[] = [];
const workspaceMenu = () => page.getByRole('menu', { name: 'Workspace actions', exact: true });
const openMenu = () =>
  page.locator('#main > .page').click({ button: 'right', position: { x: 10, y: 10 } });
const editFrom =
  (field: Locator, x = 20) =>
  async (name: string) => {
    await field.click({ button: 'right', position: { x, y: 15 } });
    const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
    await menu.getByRole('menuitem', { name, exact: true }).click();
    await menu.waitFor({ state: 'detached' });
  };

beforeAll(async () => {
  host = await setup();
  host.daemon.service.createCard({ company: 'Fictional Menu Studio', title: 'Engineer' });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
}, 60000);
beforeEach(async () => {
  await page.goto(`${host.daemon.url}/pipeline`, { waitUntil: 'domcontentloaded' });
  await page.locator('.job-actions-trigger').first().waitFor({ timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 40000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test('workspace context actions navigate between every main page', async () => {
  // From Pipeline through every other page, Home first.
  for (const [view, path] of Object.entries(viewPaths).filter(([view]) => view !== 'pipeline')) {
    await openMenu();
    await workspaceMenu().waitFor();
    await page.getByRole('menuitem', { name: 'Go to…', exact: true }).press('ArrowRight');
    await page
      .getByRole('menuitem', { name: viewTitles[view as keyof typeof viewTitles], exact: true })
      .click();
    if (path === '/chat')
      await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/chat\//);
    else await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await page.locator('#main > .page').waitFor();
  }
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  await openMenu();
  await expect.poll(() => workspaceMenu().isVisible()).toBe(true);
  await page.screenshot({ path: '/tmp/pitchcrew-workspace-context-menu.png' });
  await page.keyboard.press('Escape');
  // Back to Pipeline, the page the loop starts from, so Go to… is checked for it too.
  await openMenu();
  await page.getByRole('menuitem', { name: 'Go to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Pipeline', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/pipeline');
  await page.getByRole('heading', { name: 'Pipeline', exact: true }).waitFor();
  expect(errors).toEqual([]);
}, 60000);

test('workspace actions open existing search and creation dialogs with focus', async () => {
  for (const name of ['Search workspace…', 'Add job…', 'New conversation…']) {
    await openMenu();
    await page.getByRole('menuitem', { name, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await expect
      .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
});

test('copies the selected text and clicked link without navigating', async () => {
  const heading = page.getByRole('heading', { name: 'Pipeline', exact: true });
  await heading.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await heading.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy selected text', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Pipeline');
  const link = page.getByRole('link', { name: /^Profile/ }).first();
  const href = await link.evaluate((element) => (element as HTMLAnchorElement).href);
  await link.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(href);
  expect(new URL(page.url()).pathname).toBe('/pipeline');
});

test('the text menu pastes into a field and refresh preserves the local draft', async () => {
  const input = page.getByRole('textbox', { name: 'Search jobs', exact: true });
  await page.evaluate(() => navigator.clipboard.writeText('local draft'));
  await input.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
  await menu.waitFor();
  expect(await menu.getByRole('menuitem', { name: /Copy|Cut|Delete/ }).count()).toBe(0);
  await menu.getByRole('menuitem', { name: 'Paste', exact: true }).click();
  await expect.poll(() => input.inputValue()).toBe('local draft');
  expect(await workspaceMenu().count()).toBe(0);
  await openMenu();
  await page.getByRole('menuitem', { name: 'Refresh workspace', exact: true }).click();
  expect(await input.inputValue()).toBe('local draft');
  await input.fill('');
});

test('field edits preserve surrounding text and participate in undo and redo', async () => {
  const input = page.getByRole('textbox', { name: 'Search jobs', exact: true });
  const edit = editFrom(input, 52);
  await input.fill('Fictional Studio');
  await input.evaluate((field: HTMLInputElement) => field.setSelectionRange(0, 10));
  await edit('Cut');
  expect(await input.inputValue()).toBe('Studio');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Fictional ');
  await edit('Undo');
  expect(await input.inputValue()).toBe('Fictional Studio');
  await edit('Redo');
  expect(await input.inputValue()).toBe('Studio');
  await edit('Select all');
  await edit('Paste');
  await expect.poll(() => input.inputValue()).toBe('Fictional ');
  await edit('Select all');
  await edit('Delete');
  expect(await input.inputValue()).toBe('');
});

test('passwords cannot be copied or cut and read-only fields cannot be modified', async () => {
  const input = page.getByRole('textbox', { name: 'Search jobs', exact: true });
  await input.fill('Fictional Studio');
  const field = page.locator('input[aria-label="Search jobs"]');
  const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
  for (const password of [true, false]) {
    await field.evaluate((element: HTMLInputElement, password) => {
      element.type = password ? 'password' : 'text';
      element.readOnly = !password;
      element.select();
    }, password);
    await field.click({ button: 'right', position: { x: 52, y: 16 } });
    await menu.waitFor();
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true }).count();
    expect(await item('Cut')).toBe(0);
    expect(await item('Copy selected text')).toBe(password ? 0 : 1);
    expect(await item('Paste')).toBe(password ? 1 : 0);
    if (!password) expect(await item('Delete')).toBe(0);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    expect(await field.inputValue()).toBe('Fictional Studio');
  }
});

test('highlighted text takes priority over job actions and ordinary right-click still opens the job menu', async () => {
  const title = page.locator('.clay-job-card-title').first();
  await title.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await title.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
  await menu.getByRole('menuitem', { name: 'Copy selected text', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Engineer');
  await menu.waitFor({ state: 'detached' });
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await title.click({ button: 'right' });
  await page.getByRole('menu', { name: 'Job actions', exact: true }).waitFor();
  await page.keyboard.press('Escape');
});

test('highlighted textarea and document text can be copied inside a dialog while preserving its draft', async () => {
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add job', exact: true });
  const input = dialog.getByRole('textbox', { name: 'Job description', exact: true });
  await input.fill('Selected description\nKeep this draft');
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 20));
  await input.click({ button: 'right', position: { x: 20, y: 15 } });
  const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
  await menu.getByRole('menuitem', { name: 'Copy selected text', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Selected description');
  await expect
    .poll(() => input.evaluate((element) => element === document.activeElement))
    .toBe(true);
  expect(await input.inputValue()).toBe('Selected description\nKeep this draft');
  const intro = dialog.getByRole('heading', { name: 'Add job', exact: true });
  const text = await intro.innerText();
  await intro.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await intro.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Copy selected text', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  expect(await dialog.isVisible()).toBe(true);
  await input.fill('');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
});

test('chat edits use the composer history and never send the draft', async () => {
  await openMenu();
  await page.getByRole('menuitem', { name: 'Go to…', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Chat', exact: true }).click();
  const editor = page.locator('.chat-rich-input');
  await editor.fill('Selected chat draft');
  const edit = editFrom(editor);
  await edit('Select all');
  await edit('Copy selected text');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Selected chat draft');
  expect(await editor.innerText()).toBe('Selected chat draft');
  await expect
    .poll(() => editor.evaluate((element) => element === document.activeElement))
    .toBe(true);
  await edit('Select all');
  await edit('Delete');
  await expect.poll(() => editor.textContent()).toBe('');
  await edit('Undo');
  await expect.poll(() => editor.innerText()).toBe('Selected chat draft');
  await edit('Redo');
  await expect.poll(() => editor.textContent()).toBe('');
  await edit('Paste');
  await expect.poll(() => editor.innerText()).toBe('Selected chat draft');
  await edit('Turn off spell check');
  expect(await editor.evaluate((element: HTMLElement) => element.spellcheck)).toBe(false);
  await edit('Turn on spell check');
  expect(await editor.evaluate((element: HTMLElement) => element.spellcheck)).toBe(true);
  await editor.fill('');
  expect(errors).toEqual([]);
}, 30000);

test('note actions include lines beyond the visible editor and respect its history', async () => {
  const text = 'Fictional work history\n'.repeat(250);
  await host.daemon.service.saveProfile('notes.md', text);
  await page.goto(`${host.daemon.url}/profile`, { waitUntil: 'domcontentloaded' });
  const editor = page.getByRole('textbox', { name: 'Profile Markdown', exact: true });
  const edit = editFrom(editor);
  await edit('Select all');
  await expect.poll(() => editorSelection(editor)).toEqual([0, text.length]);
  await edit('Copy selected text');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await edit('Delete');
  await expect.poll(() => editorValue(editor)).toBe('');
  await editor.click({ button: 'right', position: { x: 20, y: 15 } });
  const emptyMenu = page.getByRole('menu', { name: 'Text actions', exact: true });
  await emptyMenu.waitFor();
  expect(
    await emptyMenu
      .getByRole('menuitem', { name: 'Select all', exact: true })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  await page.keyboard.press('Escape');
  await emptyMenu.waitFor({ state: 'detached' });
  await edit('Undo');
  await expect.poll(() => editorValue(editor)).toBe(text);
});

test('non-prose inputs skip spell check and ignore unrelated page selections', async () => {
  const heading = page.getByRole('heading', { name: 'Pipeline', exact: true });
  await heading.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  const field = page.locator('input[aria-label="Search jobs"]');
  await field.evaluate((element: HTMLInputElement) => {
    element.type = 'number';
    element.value = '';
  });
  await field.click({ button: 'right', position: { x: 20, y: 15 } });
  const menu = page.getByRole('menu', { name: 'Text actions', exact: true });
  await menu.waitFor();
  expect(await menu.getByRole('menuitem', { name: /Copy|Cut|Delete|spell check/i }).count()).toBe(
    0,
  );
  expect(await menu.locator('[role="group"]:empty').count()).toBe(0);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  await openMenu();
  await workspaceMenu().waitFor();
  expect(await workspaceMenu().locator('[role="group"]:empty').count()).toBe(0);
  await page.keyboard.press('Escape');
});
