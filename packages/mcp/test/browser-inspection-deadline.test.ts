import { browserReadDeadline } from '../src/computer/read-deadline.ts';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { createBrowserDriver } from '../src/computer/driver.ts';

it('includes time spent behind another inspection in the read deadline', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent('<label>Work sample<input required></label>');
    const stalled = vi
      .spyOn(page, 'evaluate')
      .mockImplementationOnce(() => new Promise<never>(() => {}))
      .mockImplementationOnce(() => new Promise<never>(() => {}));
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const options = { includeImage: false };
    const firstFailure = vi.fn();
    const first = driver.snapshot(options).catch(firstFailure);
    await vi.waitFor(() => expect(stalled).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(10000);
    const secondFailure = vi.fn();
    const second = driver.snapshot(options).catch(secondFailure);
    await vi.advanceTimersByTimeAsync(15000);
    const timeout = expect.objectContaining({
      message: expect.stringContaining('Browser inspection timed out'),
    });
    expect(firstFailure).toHaveBeenCalledWith(timeout);
    expect(secondFailure).toHaveBeenCalledWith(timeout);
    expect(stalled).toHaveBeenCalledTimes(2);
    await Promise.all([first, second]);
    vi.useRealTimers();
    const recovered = await driver.snapshot(options);
    expect(recovered.controls).toMatchObject([{ label: 'Work sample', required: true }]);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await driver.close();
  }
});

it('skips an expired inspection while preserving the render queue order', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  let finishResize!: () => void;
  const resize = new Promise<void>((resolve) => {
    finishResize = resolve;
  });
  try {
    const sizing = vi.spyOn(page, 'setViewportSize').mockReturnValueOnce(resize);
    const evaluate = vi.spyOn(page, 'evaluate');
    const resizeResult = driver.resize!({ width: 1000, height: 700 });
    await vi.waitFor(() => expect(sizing).toHaveBeenCalled());
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const options = { includeImage: false };
    const onTimeout = vi.fn();
    const expired = driver.snapshot(options).catch(onTimeout);
    await vi.advanceTimersByTimeAsync(15000);
    expect(onTimeout).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Browser inspection timed out') }),
    );
    await expired;
    const next = driver.snapshot(options);
    await vi.advanceTimersByTimeAsync(0);
    expect(evaluate).not.toHaveBeenCalled();
    vi.useRealTimers();
    finishResize();
    await resizeResult;
    await next;
    expect(evaluate).toHaveBeenCalledTimes(1);
  } finally {
    finishResize();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await driver.close();
  }
});

it.each(['document', 'frame text'] as const)(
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
      vi.spyOn(page.mainFrame(), 'locator').mockImplementation((selector, options) =>
        selector === ':root' ? root : locate(selector, options),
      );
      const stalled =
        stage === 'document'
          ? vi.spyOn(page, 'evaluate').mockImplementationOnce(() => new Promise<never>(() => {}))
          : vi
              .spyOn(root, 'ariaSnapshot')
              .mockImplementationOnce(() => new Promise<never>(() => {}));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const pending = driver.snapshot({ includeImage: false });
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

it.each(['late handle', 'stalled evaluation'] as const)(
  'keeps the last complete references and disposes discarded handles after a %s',
  async (stage) => {
    const browser = await chromium.launch({ headless: true });
    const driver = await createBrowserDriver(browser);
    const page = browser.contexts()[0].pages()[0];
    const options = { includeImage: false, references: true };
    try {
      await page.setContent('<label>Work sample<input required></label><button>Continue</button>');
      const first = await driver.snapshot(options);
      const oldReference = first.elements!.find((element) => element.tag === 'button')!.ref;
      const frame = page.mainFrame();
      const locate = frame.locator.bind(frame);
      const candidates = 'body,a,button,input,textarea,select,[role],[tabindex]';
      const bodySelector = `:nth-match(:is(${candidates}), 1)`;
      const inputSelector = `:nth-match(:is(${candidates}), 2)`;
      const body = locate(bodySelector);
      const candidate = locate(inputSelector);
      const bodyHandle = await body.elementHandle();
      const inputHandle = await candidate.elementHandle();
      const disposeBody = vi.spyOn(bodyHandle, 'dispose');
      const disposeInput = vi.spyOn(inputHandle, 'dispose');
      vi.spyOn(body, 'elementHandle').mockResolvedValueOnce(bodyHandle);
      let resolveLate!: (handle: typeof inputHandle) => void;
      const late = new Promise<typeof inputHandle>((resolve) => {
        resolveLate = resolve;
      });
      const stalled =
        stage === 'late handle'
          ? vi.spyOn(candidate, 'elementHandle').mockReturnValueOnce(late)
          : vi.spyOn(inputHandle, 'evaluate').mockReturnValueOnce(late);
      if (stage === 'stalled evaluation')
        vi.spyOn(candidate, 'elementHandle').mockResolvedValueOnce(inputHandle);
      vi.spyOn(frame, 'locator').mockImplementation((selector, locatorOptions) =>
        selector === bodySelector
          ? body
          : selector === inputSelector
            ? candidate
            : locate(selector, locatorOptions),
      );
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const pending = driver.snapshot(options);
      await vi.waitFor(() => expect(stalled).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(15000);
      const fallback = await pending;
      vi.useRealTimers();
      expect(fallback.elements).toBeUndefined();
      expect(fallback.text).toContain('Element reference collection timed out.');
      expect(fallback.controls).toMatchObject([{ label: 'Work sample', required: true }]);
      expect(fallback.uninspected).toEqual([]);
      expect(fallback.digest).toBe(first.digest);
      expect(disposeBody).toHaveBeenCalledOnce();
      if (stage === 'late handle') expect(disposeInput).not.toHaveBeenCalled();
      else expect(disposeInput).toHaveBeenCalledOnce();
      resolveLate(inputHandle);
      await vi.waitFor(() => expect(disposeInput).toHaveBeenCalledOnce());
      await expect(
        driver.resolveAction!({ kind: 'click', selector: oldReference }),
      ).resolves.toMatchObject({
        selector: expect.stringContaining(':nth-match'),
      });
      const recovered = await driver.snapshot(options);
      expect(recovered.elements).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'Continue' })]),
      );
      await expect(
        driver.resolveAction!({ kind: 'click', selector: oldReference }),
      ).rejects.toThrow('reference expired');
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
