import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

const host = 'https://posthog-fixture.invalid';
let cache: string;
let server: ViteDevServer;
let browser: Browser;
let page: Page;
let fixtureUrl: string;

type TransportRequest = { event: string; uuid: string; retry: string | null; options: RequestInit };

beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'pitchcrew-analytics-sdk-'));
  server = await createServer({
    root: fileURLToPath(new URL('../../..', import.meta.url)),
    configFile: false,
    cacheDir: cache,
    logLevel: 'error',
    optimizeDeps: {
      entries: [],
      include: ['zustand', 'posthog-js/rrweb'],
      exclude: ['posthog-js/no-external'],
    },
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'analytics-transport-fixture',
        configureServer(vite) {
          vite.middlewares.use('/transport-fixture', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end('<!doctype html><title>Analytics transport fixture</title><p>Fixture</p>');
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  fixtureUrl = `http://127.0.0.1:${address.port}/transport-fixture`;
  browser = await chromium.launch();
}, 30_000);

beforeEach(async () => {
  page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36',
  });
  await page.addInitScript((host) => {
    Object.defineProperty(navigator, 'webdriver', { value: false });
    Object.defineProperty(navigator, 'userAgentData', { value: { brands: [] } });
    const originalFetch = window.fetch.bind(window);
    const requests: TransportRequest[] = [];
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
      const payload = JSON.parse(encoded);
      const events: Pick<TransportRequest, 'event' | 'uuid'>[] = payload.batch ?? [payload];
      const retry = new URL(String(input)).searchParams.get('retry_count');
      requests.push(
        ...events.map(({ event, uuid }) => ({ event, uuid, retry, options: options! })),
      );
      const failure = Reflect.get(window, 'transportFailure');
      if (events.some(({ event }) => event === failure))
        return new Response('{}', { status: retry ? 200 : 503 });
      if (events.some(({ event }) => event === 'workflow_started'))
        return new Response('{}', { status: 200 });
      options?.signal?.throwIfAborted();
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason));
      });
    };
  }, host);
  await page.route('https://**/*', (route) => route.abort());
  await page.goto(fixtureUrl);
  await page.clock.install();
  await page.addScriptTag({
    type: 'module',
    content: `
          import { analytics, sdkConfig } from '/src/Analytics/client.ts';
          import { useDevicePreferences } from '/src/lib/device-preferences.ts';
          sdkConfig.on_request_error = ({ statusCode }) => window.transportStatus = statusCode;
          window.transportFixture = { analytics, sdkConfig, useDevicePreferences };
        `,
  });
  await page.waitForFunction(() => Reflect.has(window, 'transportFixture'));
}, 30_000);

afterEach(async () => page?.context().close());

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
});

it('uses private transport and aborts only sends covered by the withdrawn consent', async () => {
  const result = await page.evaluate(async (host) => {
    const requests = Reflect.get(window, 'transportRequests') as TransportRequest[];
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
    const starter = {
      draft_kind: 'initial',
      starter: 'cover-letter',
      delivery: 'available',
    } as const;
    analytics.capture('packet_starter_skill', starter);
    const skillUsage = await afterSend('packet_starter_skill');
    const byAgent = { agent: 'submitter', starter: 'cover-letter', delivery: 'on_demand' } as const;
    analytics.capture('agent_starter_skill', byAgent);
    const agentUsage = await afterSend('agent_starter_skill');
    preferences.setAnalytics(false);
    const usageAborted = usage.signal?.aborted;
    const skillUsageAborted = skillUsage.signal?.aborted;
    analytics.capture('packet_starter_skill', starter);
    analytics.capture('agent_starter_skill', byAgent);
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
      skillUsageAborted,
      agentUsageAborted: agentUsage.signal?.aborted,
      newUsageActive: !newUsage.signal?.aborted,
    };
  }, host);
  expect(result).toEqual({
    enabled: true,
    events: [
      'chat_sent',
      'app_startup_finished',
      'packet_starter_skill',
      'agent_starter_skill',
      'profile_saved',
    ],
    privateTransport: true,
    diagnosticAborted: true,
    usageStillActive: true,
    usageAborted: true,
    skillUsageAborted: true,
    agentUsageAborted: true,
    newUsageActive: true,
  });
});

it.each([
  { preference: 'setAnalytics', event: 'job_created' },
  { preference: 'setDiagnostics', event: 'api_request_finished' },
  { preference: 'setReplay', event: '$snapshot' },
] as const)('drops a failed $event upload on $preference(false)', async ({ preference, event }) => {
  const enabled = await page.evaluate(
    async ({ host, event }) => {
      const { analytics, sdkConfig, useDevicePreferences } = Reflect.get(
        window,
        'transportFixture',
      ) as typeof import('../client.ts') & typeof import('../../lib/device-preferences.ts');
      sdkConfig.disable_compression = true;
      Reflect.set(window, 'transportFailure', event);
      useDevicePreferences.getState().setReplay(event === '$snapshot');
      const ready = await analytics.setEnabled(true, { token: 'phc_fixture123', host });
      if (event === 'job_created') analytics.capture(event);
      if (event === 'api_request_finished')
        analytics.captureDiagnostic(event, {
          operation: 'job_created',
          result: 'success',
          duration_ms: 10,
        });
      return ready;
    },
    { host, event },
  );
  expect(enabled).toBe(true);

  // The real recorder flushes its initial snapshot on its five-second interval.
  await page.waitForFunction(() => Reflect.get(window, 'transportStatus') === 503, undefined, {
    timeout: 10_000,
  });
  const attempts = () =>
    page.evaluate(
      (event) =>
        (Reflect.get(window, 'transportRequests') as TransportRequest[])
          .filter((request) => request.event === event)
          .map(({ uuid, retry }) => ({ uuid, retry })),
      event,
    );
  const original = await attempts();
  expect(original).toEqual([{ uuid: expect.any(String), retry: null }]);

  await page.evaluate((preference) => {
    const { analytics, useDevicePreferences } = Reflect.get(
      window,
      'transportFixture',
    ) as typeof import('../client.ts') & typeof import('../../lib/device-preferences.ts');
    useDevicePreferences.getState()[preference](false);
    analytics.capture('workflow_started');
  }, preference);
  await page.clock.fastForward(12_000);
  expect(await attempts()).toEqual(original);
  const usageSent = await page.evaluate(() =>
    (Reflect.get(window, 'transportRequests') as TransportRequest[]).some(
      ({ event }) => event === 'workflow_started',
    ),
  );
  expect(usageSent).toBe(preference !== 'setAnalytics');
});
