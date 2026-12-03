import { app, type BrowserWindow } from 'electron';

/** Milliseconds from this process's launch to a wall-clock time. */
const sinceLaunch = (at: number) => Math.round(at - (Date.now() - process.uptime() * 1000));

/**
 * Hidden smoke only: the local startup page loads and exposes exactly its step feed, which
 * replays the steps sent before it subscribed. Main opens the app only after this check.
 * Resolves with the bridge and, from process launch, when the page loaded and showed a step.
 */
export const checkStartupPage = (window: BrowserWindow, page: string) =>
  new Promise<{ bridge: string; loadedMs: number; stepMs: number }>((resolve) => {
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
            return { bridge, extra, replayed: Array.isArray(phases), shownAt: Date.now() };
          })()`,
        )
        .then((result: { bridge: string; extra: string[]; replayed: boolean; shownAt: number }) => {
          if (result.bridge !== 'subscribe' || result.extra.length || !result.replayed)
            throw new Error('The startup page bridge is missing or exposes extra capabilities.');
          resolve({ bridge: result.bridge, loadedMs, stepMs: sinceLaunch(result.shownAt) });
        })
        .catch(fail);
    });
  });
