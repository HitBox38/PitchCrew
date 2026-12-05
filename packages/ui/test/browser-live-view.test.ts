import { chromium, type Browser, type Page } from 'playwright';
import { defaultCapabilities, type Role } from '@pitchcrew/core';
import { createBrowserDriver } from '../../mcp/src/computer.ts';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { setup, cleanup } from './helpers/daemon.ts';
import { writeFile } from 'node:fs/promises';

let browser: Browser;
let computerBrowser: Browser;
let page: Page;
let website: Page;
let host: Awaited<ReturnType<typeof setup>>;
let subscriptions = 0;
const errors: string[] = [];
const samples = 12;
const markerStep = 16;
beforeAll(async () => {
  computerBrowser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(computerBrowser);
  const subscribe = driver.subscribeFrames!;
  driver.subscribeFrames = (receive) => {
    subscriptions++;
    const stop = subscribe(receive);
    return () => {
      subscriptions--;
      stop();
    };
  };
  website = computerBrowser.contexts()[0].pages()[0];
  await website.setContent(`<title>Fictional application</title><style>
    body{margin:0} #track{position:fixed;left:0;top:0;width:${samples * markerStep}px;height:48px;background:black}
    #marker{width:0;height:100%;background:white}
    input{position:fixed;left:100px;top:80px;width:200px} main{height:20000px;background:repeating-linear-gradient(#fff 0 40px,#bbb 40px 80px)}
    </style><div id="track"><div id="marker"></div></div><input id="name" oninput="document.querySelector('#marker').style.width=(this.value.length*${markerStep})+'px'"><main></main>`);
  host = await setup(false, { browserLaunch: async () => driver });
  const service = host.daemon.service;
  const role = service.board.get<Role>('role', 'writer');
  service.board.record(
    'role',
    { ...role, capabilities: { ...defaultCapabilities, ...role.capabilities, computerUse: true } },
    'user',
    'Enable fixture browser',
  );
  await service.computer.openBrowser('writer', 'writer', null);
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${host.daemon.url}/chat/writer`, { waitUntil: 'domcontentloaded' });
  await page.locator('button[aria-controls="agent-browser-panel"]').waitFor({ timeout: 30000 });
  const later = page.getByRole('button', { name: 'Set up later', exact: true });
  if (await later.isVisible()) await later.click();
  await page.locator('button[aria-controls="agent-browser-panel"]').click();
  await page.locator('.browser-live-view img').waitFor();
}, 60000);
afterAll(async () => {
  await browser?.close();
  await cleanup();
  await computerBrowser?.close();
});

const marker = () =>
  page.locator('.browser-live-view img').evaluate(
    (element, { samples, markerStep }) => {
      const image = element as HTMLImageElement;
      if (!image.complete || image.naturalWidth < samples * markerStep) return -1;
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      // Sample the center of each step. Black and white survive lossy screencast frames.
      const { data } = context.getImageData(0, 8, samples * markerStep, 1);
      let filled = 0;
      for (let i = 0; i < samples; i += 1) {
        if (data[(i * markerStep + markerStep / 2) * 4] > 128) filled += 1;
      }
      return filled;
    },
    { samples, markerStep },
  );

/** Explicit takeover while the agent is idle lives under Browser options. */
const takeControl = async () => {
  await page.getByRole('button', { name: 'Browser options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Keep control until I return it', exact: true }).click();
};
const controlReleased = () => page.locator('.browser-state-chip[data-tone="idle"]').waitFor();
const returnControl = async () => {
  await page.getByRole('button', { name: 'Return to agent', exact: true }).click();
  await controlReleased();
};

test('takes private control, presents typed changes through the real HTTP stream and resumes cleanly', async () => {
  await takeControl();
  await page.getByRole('button', { name: 'Return to agent', exact: true }).waitFor();
  await page.locator('.browser-manual-input').waitFor();
  // Taking control mounts the manual-input bar, shrinking the panel height and queuing a resize.
  await vi.waitFor(async () => {
    const expected = await page.locator('.browser-live-view').evaluate((element) => ({
      width: Math.max(240, Math.min(2560, (element as HTMLElement).offsetWidth - 2)),
      height: Math.max(160, Math.min(2160, (element as HTMLElement).offsetHeight - 2)),
    }));
    expect(expected.width).toBeLessThan(1000);
    expect(website.viewportSize()).toEqual(expected);
  });
  const target = (await website.locator('#name').boundingBox())!;
  // Resizing the page for the panel replaces its frames, so wait for the resized screen frame.
  const surface = page.locator('.browser-screen');
  await surface.waitFor();
  await vi.waitFor(async () => {
    const expected = website.viewportSize()!;
    const actual = await surface.locator('img').evaluate((element) => {
      const image = element as HTMLImageElement;
      return image.complete && image.naturalWidth > 0
        ? {
            width: Number(image.getAttribute('width')),
            height: Number(image.getAttribute('height')),
          }
        : null;
    });
    expect(actual).toEqual(expected);
  });
  const bounds = (await surface.boundingBox())!;
  const scale = bounds.width / website.viewportSize()!.width;
  await surface.click({ position: { x: (target.x + 20) * scale, y: (target.y + 10) * scale } });
  await vi.waitFor(async () =>
    expect(
      await website.locator('#name').evaluate((element) => document.activeElement === element),
    ).toBe(true),
  );
  const latencies: number[] = [];
  try {
    for (let i = 1; i <= samples; i++) {
      const started = performance.now();
      await page.keyboard.type('x');
      await vi.waitFor(async () => expect(await marker()).toBe(i), { interval: 5, timeout: 5000 });
      latencies.push(performance.now() - started);
    }
  } finally {
    await returnControl();
  }
  const sorted = latencies.toSorted((a, b) => a - b);
  await writeFile(
    '/tmp/pitchcrew-browser-ui-benchmark.json',
    JSON.stringify({
      fixture:
        'UI keyboard → HTTP input → Chromium → HTTP frames → image decode → displayed pixels',
      samples: sorted.length,
      medianMs: Math.round(sorted[Math.floor(sorted.length / 2)]),
      p95Ms: Math.round(sorted.at(-1)!),
    }),
  );
  expect(JSON.stringify(host.daemon.service.board.events())).not.toContain('xxxxxxxxxxxx');
  expect(host.daemon.service.computer.browsers.list()[0].manual).toBe(false);
  expect(errors).toEqual([]);
});

test('unsubscribes when the panel is hidden and reconnects without changing manual pause', async () => {
  await takeControl();
  await page.getByRole('button', { name: 'Return to agent', exact: true }).waitFor();
  await page.locator('button[aria-controls="agent-browser-panel"]').click();
  await vi.waitFor(() => expect(subscriptions).toBe(0));
  expect(host.daemon.service.computer.browsers.list()[0].manual).toBe(true);
  await page.locator('button[aria-controls="agent-browser-panel"]').click();
  await page.locator('.browser-live-view img').waitFor();
  await vi.waitFor(() => expect(subscriptions).toBe(1));
  await returnControl();
  expect(errors).toEqual([]);
});

test('suspends viewing while the app document is hidden without releasing private control', async () => {
  await takeControl();
  await page.getByRole('button', { name: 'Return to agent', exact: true }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await vi.waitFor(() => expect(subscriptions).toBe(0));
  expect(host.daemon.service.computer.browsers.list()[0].manual).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('.browser-live-view img').waitFor();
  await vi.waitFor(() => expect(subscriptions).toBe(1));
  await returnControl();
  expect(errors).toEqual([]);
});
