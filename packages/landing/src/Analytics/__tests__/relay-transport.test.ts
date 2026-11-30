import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

const landingRequire = createRequire(import.meta.url);

it('discards a failed native capture instead of retrying after opt-out', async () => {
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
    const attempts: string[] = [];
    await page.route('**/*', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        const names = (body.batch ?? [body]).map((event: { event: string }) => event.event);
        attempts.push(...names);
        return route.fulfill({ status: names.includes('$web_vitals') ? 503 : 200, body: '{}' });
      }
      if (path === '/client.js')
        return route.fulfill({ contentType: 'text/javascript', body: client });
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Fixture</title>',
      });
    });
    await page.goto('https://fixture.invalid/?visitor=private-query');
    await page.clock.install();
    await page.addScriptTag({
      path: landingRequire.resolve('posthog-js/dist/array.no-external.js'),
    });
    await page.evaluate(`(async () => {
      const client = await import('/client.js');
      client.sdkConfig.disable_compression = true;
      client.sdkConfig.opt_out_useragent_filter = true;
      window.fixtureAnalytics = client.createAnalytics(async () => window.posthog);
      await window.fixtureAnalytics.setEnabled(true);
      window.fixtureAnalytics.captureWebVital({ name: 'LCP', value: 1200 });
    })()`);
    await expect.poll(() => attempts).toContain('$web_vitals');
    await page.evaluate('window.fixtureAnalytics.setEnabled(false)');
    await page.clock.runFor(7000);
    await page.evaluate("fetch('/barrier')");
    expect(attempts).toEqual(['$pageview', 'landing_page_viewed', '$web_vitals']);
  } finally {
    await browser.close();
  }
});
