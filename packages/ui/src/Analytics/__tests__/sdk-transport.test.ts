import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const host = 'https://posthog-fixture.invalid';
let cache: string;
let server: ViteDevServer;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'pitchcrew-analytics-sdk-'));
  server = await createServer({
    root: fileURLToPath(new URL('../../..', import.meta.url)),
    configFile: false,
    cacheDir: cache,
    logLevel: 'error',
    optimizeDeps: { entries: [], include: ['zustand'], exclude: ['posthog-js/no-external'] },
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'analytics-transport-fixture',
        configureServer(vite) {
          vite.middlewares.use('/transport-fixture', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end('<!doctype html><title>Analytics transport fixture</title>');
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  browser = await chromium.launch();
  page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36',
  });
  await page.addInitScript((host) => {
    Object.defineProperty(navigator, 'webdriver', { value: false });
    Object.defineProperty(navigator, 'userAgentData', { value: { brands: [] } });
    const originalFetch = window.fetch.bind(window);
    const requests: { event: string; options: RequestInit }[] = [];
    Object.assign(window, { transportRequests: requests });
    window.fetch = async (input, options) => {
      if (!String(input).startsWith(host)) return originalFetch(input, options);
      const body = options?.body;
      const encoded =
        body instanceof ArrayBuffer
          ? await new Response(
              new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip')),
            ).text()
          : String(body);
      const event = JSON.parse(encoded).batch[0].event as string;
      requests.push({ event, options: options! });
      if (event === 'job_created') return new Response('{}', { status: 503 });
      options?.signal?.throwIfAborted();
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason));
      });
    };
  }, host);
  await page.route('https://**/*', (route) => route.abort());
  await page.goto(`http://127.0.0.1:${address.port}/transport-fixture`);
  await page.clock.install();
  await page.addScriptTag({
    type: 'module',
    content: `
          import { analytics } from '/src/Analytics/client.ts';
          import { useDevicePreferences } from '/src/lib/device-preferences.ts';
          window.transportFixture = { analytics, useDevicePreferences };
        `,
  });
  await page.waitForFunction(() => Reflect.has(window, 'transportFixture'));
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
});

it('uses the real SDK without retrying failed requests and aborts sends on consent changes', async () => {
  const result = await page.evaluate(async (host) => {
    const requests = Reflect.get(window, 'transportRequests') as {
      event: string;
      options: RequestInit;
    }[];
    const { analytics, useDevicePreferences } = Reflect.get(
      window,
      'transportFixture',
    ) as typeof import('../client.ts') & typeof import('../../lib/device-preferences.ts');
    const preferences = useDevicePreferences.getState();
    const enabled = await analytics.setEnabled(true, { token: 'phc_fixture123', host });
    const afterSend = async (event: string) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const match = requests.find((request) => request.event === event);
        if (match) return match.options;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`Did not intercept ${event}`);
    };
    analytics.capture('job_created');
    await afterSend('job_created');
    analytics.capture('chat_sent');
    const usage = await afterSend('chat_sent');
    analytics.captureDiagnostic('app_startup_finished', {
      duration_ms: 10,
      daemon_ready_ms: 5,
    });
    const diagnostic = await afterSend('app_startup_finished');
    preferences.setDiagnostics(false);
    const diagnosticAborted = diagnostic.signal?.aborted;
    const usageStillActive = !usage.signal?.aborted;
    preferences.setAnalytics(false);
    const usageAborted = usage.signal?.aborted;
    preferences.setDiagnostics(true);
    preferences.setAnalytics(true);
    analytics.capture('profile_saved');
    const newUsage = await afterSend('profile_saved');
    return {
      enabled,
      events: requests.map(({ event }) => event),
      privateTransport: requests.every(
        ({ options }) =>
          options.referrerPolicy === 'no-referrer' &&
          options.credentials === 'omit' &&
          options.keepalive === false,
      ),
      diagnosticAborted,
      usageStillActive,
      usageAborted,
      newUsageActive: !newUsage.signal?.aborted,
    };
  }, host);
  expect(result).toEqual({
    enabled: true,
    events: ['job_created', 'chat_sent', 'app_startup_finished', 'profile_saved'],
    privateTransport: true,
    diagnosticAborted: true,
    usageStillActive: true,
    usageAborted: true,
    newUsageActive: true,
  });
  await page.clock.fastForward(60_000);
  expect(
    await page.evaluate(
      () =>
        (Reflect.get(window, 'transportRequests') as { event: string }[]).filter(
          ({ event }) => event === 'job_created',
        ).length,
    ),
  ).toBe(1);
});
