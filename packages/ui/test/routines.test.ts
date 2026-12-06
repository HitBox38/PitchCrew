import { adapters } from '../../adapters/src/index.ts';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;
let page: Page;
const errors: string[] = [];

beforeAll(async () => {
  host = await setup();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${host.daemon.url}/routines`, { waitUntil: 'domcontentloaded' });
  await page.locator('.routine-row').first().waitFor({ state: 'attached', timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
}, 60000);

afterAll(async () => {
  vi.restoreAllMocks();
  await browser?.close();
  await cleanup();
});

test('runs a paused routine on demand when its Run button is pressed', async () => {
  let complete!: (result: { reply: string }) => void;
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const routine = host.daemon.service.saveRoutine({
    name: 'Fictional on-demand check',
    roleId: 'scout',
    content: 'Review fictional postings on demand.',
    cardId: null,
    startAt: '2030-01-01T09:00:00Z',
    timezone: 'UTC',
    cron: '0 9 * * *',
    intervalMinutes: null,
    maxRuns: null,
    endsAt: null,
    enabled: false,
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  const row = page.locator('.routine-row').filter({ hasText: routine.name });
  await row.waitFor();

  const runButton = row.getByRole('button', { name: `Run ${routine.name} now`, exact: true });
  const scheduleSwitch = row.getByRole('switch', {
    name: `Run ${routine.name} on schedule`,
    exact: true,
  });
  expect(await runButton.isEnabled()).toBe(true);
  expect(await scheduleSwitch.getAttribute('aria-checked')).toBe('false');

  await runButton.click();
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
  await expect.poll(() => runButton.isDisabled()).toBe(true);
  await row.getByText('Running', { exact: true }).waitFor();
  expect(await scheduleSwitch.getAttribute('aria-checked')).toBe('false');

  complete({ reply: 'Fictional on-demand check finished.' });
  await row.getByText(/Last run completed/).waitFor();
  await expect.poll(() => runButton.isEnabled()).toBe(true);
  await row.getByText(/1 run\b/).waitFor();
  expect(await scheduleSwitch.getAttribute('aria-checked')).toBe('false');

  // Pressing the button again starts another run on demand.
  chat.mockResolvedValue({ reply: 'Second fictional on-demand check finished.' });
  await runButton.click();
  await row.getByText(/2 runs\b/).waitFor();
  expect(chat).toHaveBeenCalledTimes(2);
  expect(errors).toEqual([]);
});
