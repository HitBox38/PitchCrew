import { app, type BrowserWindow } from 'electron';

/**
 * Hidden smoke only: the local startup page loads and exposes exactly its step feed, which
 * replays the steps sent before it subscribed. Main opens the app only after this check.
 */
export const checkStartupPage = (window: BrowserWindow, page: string) =>
  new Promise<string>((resolve) => {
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
      void window.webContents
        .executeJavaScript(
          `(async () => {
            const extra = ['pitchcrewStartup', 'pitchcrewUpdates', 'pitchcrewBrowser', 'pitchcrewLinks'].filter((name) => name in window);
            const bridge = Object.keys(window.pitchcrewBoot ?? {}).join(',');
            const phases = await new Promise((resolve) => {
              const stop = window.pitchcrewBoot.subscribe((list) => { stop(); resolve(list); });
            });
            return { bridge, extra, replayed: Array.isArray(phases) };
          })()`,
        )
        .then((result: { bridge: string; extra: string[]; replayed: boolean }) => {
          if (result.bridge !== 'subscribe' || result.extra.length || !result.replayed)
            throw new Error('The startup page bridge is missing or exposes extra capabilities.');
          resolve(result.bridge);
        })
        .catch(fail);
    });
  });
