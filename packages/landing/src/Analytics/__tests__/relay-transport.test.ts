import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

const landingRequire = createRequire(import.meta.url);

it('preserves native pageleave while keeping relay requests private and disabling retries', async () => {
  const { stdout: client } = await promisify(execFile)(
    process.env.PITCHCREW_BUN_EXECUTABLE ?? 'bun',
    [
      '--no-env-file',
      '--no-install',
      'build',
      landingRequire.resolve('../client.ts'),
      '--target=browser',
      '--external=posthog-js/*',
      '--define=process.env.NEXT_PUBLIC_POSTHOG_TOKEN="phc_fixture_transport"',
      '--define=process.env.NEXT_PUBLIC_POSTHOG_HOST="/relay"',
    ],
    { windowsHide: true },
  );
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    type Event = { event: string; uuid: string; properties: Record<string, unknown> };
    const attempts: (Event & { retry: string | null })[] = [];
    const relayHeaders: Record<string, string>[] = [];
    await page
      .context()
      .addCookies([
        { name: 'fixture_private', value: 'private-cookie', url: 'https://fixture.invalid' },
      ]);
    await page.route('**/*', async (route) => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      if (request.method() === 'POST') {
        const headers = await request.allHeaders();
        relayHeaders.push(headers);
        const body =
          searchParams.get('compression') === 'base64'
            ? JSON.parse(
                Buffer.from(
                  new URLSearchParams(request.postData() ?? '').get('data') ?? '',
                  'base64',
                ).toString(),
              )
            : request.postDataJSON();
        const events: Event[] = body.batch ?? [body];
        const retry = searchParams.get('retry_count');
        attempts.push(...events.map((event) => ({ ...event, retry })));
        return route.fulfill({
          status: !retry && events.some(({ event }) => event === '$pageview') ? 503 : 200,
          body: '{}',
        });
      }
      if (pathname === '/client.js')
        return route.fulfill({ contentType: 'text/javascript', body: client });
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Fixture</title>',
      });
    });
    await page.goto('https://fixture.invalid/?visitor=private-query');
    await page.clock.install();
    await page.evaluate(() => {
      const fetcher = window.fetch.bind(window);
      window.fetch = (input, options) => {
        if (String(input).includes('/relay/')) {
          window.dispatchEvent(
            new CustomEvent('fixture-relay-fetch', { detail: options?.keepalive }),
          );
        }
        return fetcher(input, options);
      };
    });
    await page.addScriptTag({
      path: landingRequire.resolve('posthog-js/dist/array.no-external.js'),
    });
    await page.evaluate(`(async () => {
      const client = await import('/client.js');
      client.sdkConfig.disable_compression = true;
      client.sdkConfig.opt_out_useragent_filter = true;
      client.sdkConfig.on_request_error = ({ statusCode }) => window.fixtureStatus = statusCode;
      window.fixtureAnalytics = client.createAnalytics(async () => window.posthog);
      await window.fixtureAnalytics.setEnabled(true);
      window.fixtureAnalytics.captureWebVital({ name: 'LCP', value: 1200 });
    })()`);
    await page.waitForFunction(() => Reflect.get(window, 'fixtureStatus') === 503);
    await expect
      .poll(() => attempts.map(({ event }) => event).sort())
      .toEqual(['$pageview', '$web_vitals', 'landing_page_viewed']);
    const pageviews = () => attempts.filter(({ event }) => event === '$pageview');
    const original = pageviews();
    expect(original).toEqual([expect.objectContaining({ uuid: expect.any(String), retry: null })]);
    await page.clock.runFor(1000);
    const keepalive = await page.evaluate(async () => {
      let keepalive: boolean | undefined;
      window.addEventListener(
        'fixture-relay-fetch',
        (event) => {
          if (event instanceof CustomEvent) keepalive = event.detail;
        },
        { once: true },
      );
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      return keepalive;
    });
    const pageleave = () => attempts.find(({ event }) => event === '$pageleave');
    await expect.poll(pageleave).toBeDefined();
    expect(pageleave()?.properties.$prev_pageview_duration).toBeGreaterThanOrEqual(1);
    for (const headers of relayHeaders) {
      expect(headers).not.toHaveProperty('cookie');
      expect(headers).not.toHaveProperty('referer');
    }
    expect(keepalive).toBe(true);
    await page.evaluate('window.fixtureAnalytics.setEnabled(false)');
    await page.evaluate('window.fixtureAnalytics.capturePageview()');
    await page.clock.runFor(12_000);
    await page.evaluate("fetch('/barrier')");
    expect(pageviews()).toEqual(original);
    expect(attempts.slice(3).map(({ event }) => event)).toEqual(['$pageleave']);
  } finally {
    await browser.close();
  }
});
