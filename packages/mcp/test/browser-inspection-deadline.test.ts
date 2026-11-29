import { browserReadDeadline } from '../src/computer/read-deadline.ts';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { createBrowserDriver } from '../src/computer/driver.ts';

it.each(['document', 'frame text', 'reference'] as const)(
  'bounds stalled %s reads without saving incomplete evidence or blocking later inspection',
  async (stage) => {
    const browser = await chromium.launch({ headless: true });
    const driver = await createBrowserDriver(browser);
    const page = browser.contexts()[0].pages()[0];
    try {
      await page.setContent('<label>Work sample<input required></label>');
      await driver.snapshot({ includeImage: false });
      const root = page.mainFrame().locator(':root');
      const locate = page.mainFrame().locator.bind(page.mainFrame());
      const candidateSelector =
        ':nth-match(:is(body,a,button,input,textarea,select,[role],[tabindex]), 1)';
      const candidate = page.mainFrame().locator(candidateSelector);
      if (stage !== 'document') {
        vi.spyOn(page.mainFrame(), 'locator').mockImplementation((selector, options) =>
          selector === ':root'
            ? root
            : selector === candidateSelector
              ? candidate
              : locate(selector, options),
        );
      }
      const stalled =
        stage === 'document'
          ? vi.spyOn(page, 'evaluate').mockImplementationOnce(() => new Promise<never>(() => {}))
          : stage === 'reference'
            ? vi
                .spyOn(candidate, 'isVisible')
                .mockImplementationOnce(() => new Promise<never>(() => {}))
            : vi
                .spyOn(root, 'ariaSnapshot')
                .mockImplementationOnce(() => new Promise<never>(() => {}));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const pending = driver.snapshot({ includeImage: false, references: stage === 'reference' });
      let failure: unknown;
      void pending.catch((error) => {
        failure = error;
      });
      await vi.waitFor(() => expect(stalled).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(15000);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).toMatchObject({
        message: expect.stringContaining('Browser inspection timed out'),
      });
      vi.useRealTimers();
      stalled.mockRestore();
      const recovered = await driver.snapshot({ includeImage: false });
      expect(recovered.controls).toMatchObject([{ label: 'Work sample', required: true }]);
      expect(recovered.uninspected).toEqual([]);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      await driver.close();
    }
  },
);

it('shares one deadline across successive reads and starts no read after expiry', async () => {
  vi.useFakeTimers();
  try {
    const read = browserReadDeadline();
    const first = read(
      () => new Promise<string>((resolve) => setTimeout(() => resolve('ready'), 10000)),
    );
    await vi.advanceTimersByTimeAsync(10000);
    await expect(first).resolves.toBe('ready');
    const second = read(() => new Promise<never>(() => {}));
    const failed = expect(second).rejects.toThrow('Browser inspection timed out');
    await vi.advanceTimersByTimeAsync(5000);
    await failed;
    const late = vi.fn(async () => 'late');
    await expect(read(late)).rejects.toThrow('Browser inspection timed out');
    expect(late).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
