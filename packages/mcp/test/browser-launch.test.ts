import { expect, it, vi } from 'vitest';
import { launchBrowser } from '../src/computer/driver.ts';

const failure = new Error('Fixture launch failure: no usable sandbox.');
const launch = vi.hoisted(() => vi.fn());
vi.mock('playwright', () => ({ chromium: { launch, launchPersistentContext: launch } }));

it('logs why the local browser did not open and keeps it as the cause, with the sandbox on', async () => {
  launch.mockRejectedValue(failure);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = await launchBrowser().catch((caught: Error) => caught);
  expect(error).toMatchObject({
    message: expect.stringContaining('Could not open the local browser'),
  });
  expect((error as Error).cause).toBe(failure);
  expect(log).toHaveBeenCalledWith('Could not open the local browser.', failure);
  expect(launch).toHaveBeenCalledWith(expect.objectContaining({ chromiumSandbox: true }));
});
