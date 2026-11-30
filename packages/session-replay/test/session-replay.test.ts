import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { expect, it } from 'vitest';

it('ships useful wireframe snapshots and pointer interactions without private DOM data or side effects', async () => {
  const secret = 'PRIVATE_replay_ada@example.test_Users_resume_Company42';
  const require = createRequire(import.meta.url);
  const payloads: string[] = [];
  const assets: Record<string, string> = {
    '/privacy.ts': stripTypeScriptTypes(
      await readFile(require.resolve('../src/privacy.ts'), 'utf8'),
    ),
    '/replay.js': stripTypeScriptTypes(
      await readFile(require.resolve('@pitchcrew/session-replay'), 'utf8'),
    ),
    '/rrweb.js': await readFile(require.resolve('posthog-js/rrweb'), 'utf8'),
  };
  const server = createServer((request, response) => {
    if (request.url === '/capture') {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        payloads.push(body);
        response.end('ok');
      });
      return;
    }
    if (assets[request.url!]) {
      response.setHeader('content-type', 'text/javascript');
      response.end(assets[request.url!]);
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><title>${secret}</title><style>body{margin:0}nav{width:220px;height:600px}a{display:block;width:180px;height:42px}main{position:absolute;left:230px;top:0;width:600px;height:600px}</style>
      <nav><a id="nav" data-replay-surface="home" href="/?${secret}" aria-label="${secret}" title="${secret}">Home ${secret}</a></nav>
      <main data-replay-public><section id="${secret}" data-replay-surface="profile" data-company="${secret}">${secret}<input type="hidden" value="${secret}"><input type="file" aria-label="${secret}"><img src="/${secret}"></section></main>
      <script type="importmap">{"imports":{"posthog-js/rrweb":"/rrweb.js"}}</script>
      <script type="module">
      import {Replayer} from 'posthog-js/rrweb'; window.Replayer=Replayer;
      import {createReplay, loadLocalRecorder, sanitizeReplayProperties} from '/replay.js';
      window.allowed=true; window.replay=createReplay(loadLocalRecorder,()=>window.allowed,
        events=>fetch('/capture',{method:'POST',body:JSON.stringify(sanitizeReplayProperties({$snapshot_data:events,$session_id:'fixture-session',$window_id:'fixture-window'}))}));
      document.querySelector('#nav').addEventListener('click',e=>e.preventDefault());
      await window.replay.setEnabled(true); window.ready=true;
      </script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.clock.install();
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.waitForFunction(() => (window as unknown as { ready: boolean }).ready);
    await page.locator('#nav').click();
    await page.evaluate((secret) => {
      const nav = document.querySelector('#nav')!;
      nav.setAttribute('aria-label', secret + '_mutated');
      nav.setAttribute('href', '/Users/' + secret);
      nav.textContent = secret + '_mutated';
      const added = document.createElement('div');
      added.id = secret;
      added.setAttribute('data-attachment-path', secret);
      added.textContent = secret;
      document.body.appendChild(added);
      const navLink = document.createElement('a');
      navLink.setAttribute('data-replay-surface', 'pipeline');
      document.querySelector('nav')!.appendChild(navLink);
      const browser = document.createElement('aside');
      browser.id = 'agent-browser-panel';
      browser.innerHTML = `<img src="/${secret}"><p>${secret}</p>`;
      document.body.appendChild(browser);
      const sheet = document.createElement('div');
      sheet.setAttribute('role', 'dialog');
      sheet.innerHTML = `<input value="${secret}"><p>${secret}</p>`;
      document.body.appendChild(sheet);
    }, secret);
    await page.clock.runFor(5000);
    await expect.poll(() => payloads.length, { timeout: 7000 }).toBeGreaterThan(0);
    const serialized = payloads.join('\n');
    expect(serialized).not.toContain(secret);
    for (const field of ['aria-label', 'href":"/Users', 'data-attachment-path', 'data-company'])
      expect(serialized).not.toContain(field);
    const events = payloads.flatMap((payload) => JSON.parse(payload).$snapshot_data);
    expect(events.some((event) => event.type === 2)).toBe(true);
    expect(events.some((event) => event.type === 3 && event.data.source === 0)).toBe(true);
    expect(events.some((event) => event.type === 3 && event.data.source === 2)).toBe(true);
    expect(serialized).toContain('data-replay-surface');
    expect(serialized).not.toContain('"data-replay-surface":"profile"');
    expect(serialized).toContain('width:180px');
    expect(await page.locator('#nav').getAttribute('aria-label')).toBe(secret + '_mutated');
    expect(await page.locator('#nav').textContent()).toBe(secret + '_mutated');
    await page.evaluate(() => {
      const state = window as unknown as { allowed: boolean; replay: { stop(): void } };
      state.allowed = false;
      state.replay.stop();
    });
    const count = payloads.length;
    await page.locator('#nav').click();
    await page.clock.runFor(5100);
    await page.evaluate(async () => {
      await fetch('/barrier');
    });
    expect(payloads).toHaveLength(count);
    // Verify native rrweb can replay our rebuilt event schema and wireframe dimensions.
    await page.evaluate(async (events) => {
      const { Replayer } = window as unknown as {
        Replayer: new (
          events: unknown[],
          options: Record<string, unknown>,
        ) => { pause(time: number): void };
      };
      const root = document.createElement('div');
      root.id = 'replay-verification';
      document.body.appendChild(root);
      const replayer = new Replayer(events, { root, showWarning: false, showDebug: false });
      replayer.pause(0);
      (window as unknown as { replayer: unknown }).replayer = replayer;
    }, events);
    const replayFrame = page.frameLocator('#replay-verification iframe');
    await expect
      .poll(async () => replayFrame.locator('[data-replay-surface="home"]').count())
      .toBe(1);
    expect(
      await replayFrame
        .locator('[data-replay-surface="home"]')
        .evaluate((node) => node.getBoundingClientRect().width),
    ).toBe(180);
    expect(await replayFrame.locator('body').textContent()).not.toContain(secret);
    await page.evaluate(
      (elapsed) => {
        const { replayer } = window as unknown as { replayer: { pause(time: number): void } };
        replayer.pause(elapsed);
      },
      events.at(-1).timestamp - events[0].timestamp + 1,
    );
    await expect
      .poll(async () => replayFrame.locator('[data-replay-surface="pipeline"]').count())
      .toBe(1);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 20000);
