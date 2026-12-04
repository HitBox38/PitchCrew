import { app, type BrowserWindow } from 'electron';

/** Milliseconds from this process's launch to a wall-clock time. */
export const sinceLaunch = (at: number) => Math.round(at - (Date.now() - process.uptime() * 1000));

/**
 * Hidden smoke only: the local startup page loads and exposes exactly its step feed, which
 * replays the steps sent before it subscribed. Main opens the app only after this check.
 * Resolves with the bridge and, from process launch, when the page loaded and when its own
 * script had rendered a received step into the page and the next frame was painted.
 */
export const checkStartupPage = (window: BrowserWindow, page: string) =>
  new Promise<{ bridge: string; loadedMs: number; stepRenderedMs: number }>((resolve) => {
    let checked = false;
    const fail = (error: unknown) => {
      console.error('Startup page smoke check failed:', error);
      app.exit(1);
    };
    window.webContents.on('did-fail-load', (_event, _code, description, url, isMainFrame) => {
      if (isMainFrame && url === page && !checked)
        fail(new Error(`The startup page did not load (${description}).`));
    });
    window.webContents.on('did-finish-load', () => {
      if (checked || window.webContents.getURL() !== page) return;
      checked = true;
      const loadedMs = sinceLaunch(Date.now());
      void window.webContents
        .executeJavaScript(
          `(async () => {
            const extra = ['pitchcrewStartup', 'pitchcrewUpdates', 'pitchcrewBrowser', 'pitchcrewLinks'].filter((name) => name in window);
            const bridge = Object.keys(window.pitchcrewBoot ?? {}).join(',');
            const phases = await new Promise((resolve) => {
              const stop = window.pitchcrewBoot.subscribe((list) => { if (!list.length) return; stop(); resolve(list); });
            });
            const steps = document.getElementById('steps');
            const rendered = () => !!steps.querySelector('li[aria-current="step"]');
            await new Promise((resolve) => {
              if (rendered()) return resolve();
              const observer = new MutationObserver(() => { if (rendered()) { observer.disconnect(); resolve(); } });
              observer.observe(steps, { childList: true });
            });
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return { bridge, extra, replayed: Array.isArray(phases), shownAt: Date.now() };
          })()`,
        )
        .then((result: { bridge: string; extra: string[]; replayed: boolean; shownAt: number }) => {
          if (result.bridge !== 'subscribe' || result.extra.length || !result.replayed)
            throw new Error('The startup page bridge is missing or exposes extra capabilities.');
          resolve({ bridge: result.bridge, loadedMs, stepRenderedMs: sinceLaunch(result.shownAt) });
        })
        .catch(fail);
    });
  });
