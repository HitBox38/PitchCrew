import { startNativeBrowsers } from './browser/lifecycle.ts';
import { waitForRuntimeUpdates } from './runtime-maintenance.ts';
import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, session } from 'electron';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBootPage } from './boot-page.ts';
import { installExternalNavigation } from './external-navigation.ts';
import { installEditing } from './editing.ts';
import { removeOldResources } from './old-resources.ts';
import { installDesktopPermissions } from './permissions.ts';
import { installSmokeCheck } from './smoke.ts';
import { startPackagedDaemon, stopPackagedDaemon, ownsPackagedDaemon } from './packaged.ts';
import { registerDesktopUpdates } from './updates/index.ts';
import { recordUpdateEvent, updateE2E } from './updates/e2e.ts';
import {
  commitVersion,
  removeOtherVersions,
  rollBackTrial,
  writeDisplayVersion,
} from './versions/commit.ts';
import {
  boardOpenedFile,
  bootstrapInfo,
  type BootstrapInfo,
} from '@pitchcrew/orchestrator/install-versions';
import {
  daemonMarks,
  finishDaemonMarks,
  installStartupTiming,
  markDaemonPhase,
} from './startup.ts';
import { runStartup } from './startup-sequence.ts';
const createWindow = () => {
  const created = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 860,
    minHeight: 620,
    title: 'Pitchcrew',
    icon: appIcon,
    show: false,
    ...(hiddenSmoke ? { focusable: false, skipTaskbar: true } : {}),
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : {
          titleBarOverlay: {
            ...chromeColors[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
            height: 40,
          },
        }),
    // Matches the renderer's paper colour so the window never flashes before first paint.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1b1e' : '#f2f1ec',
    autoHideMenuBar: true,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
      webviewTag: true,
    },
  });
  window = created;
  if (!hiddenSmoke) created.once('ready-to-show', () => created.show());
  created.on('enter-full-screen', () => created.webContents.send('pitchcrew:fullscreen', true));
  created.on('leave-full-screen', () => created.webContents.send('pitchcrew:fullscreen', false));
  // Until openApp(), the window shows only the local startup page: it starts no navigation or popup.
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  created.webContents.on('will-navigate', (event) => {
    if (!openedWindows.has(created)) event.preventDefault();
  });
  created.on('closed', () => {
    nativeBrowsers?.closeGuests();
    if (window === created) window = null;
  });
  let browserCloseReady = false;
  let browserClosePending = false;
  let prompt: AbortController | undefined;
  let sessionEnding = false;
  // A Windows shutdown request can be canceled elsewhere. Only session-end is final.
  created.on('query-session-end', () => prompt?.abort());
  created.on('session-end', () => {
    sessionEnding = true;
    prompt?.abort();
  });
  created.on('close', (event) => {
    if (sessionEnding) return;
    if (askOnClose && !desktopCheckFile && !quitting && !updates?.isInstalling() && !handedOff) {
      event.preventDefault();
      if (prompt || checkingMaintenanceQuit || browserQuitPending) return;
      prompt = new AbortController();
      const { signal } = prompt;
      const mac = process.platform === 'darwin';
      void dialog
        .showMessageBox(created, {
          type: 'question',
          title: 'Pitchcrew',
          message: 'Shut down Pitchcrew?',
          detail: mac
            ? 'Shutting down quits Pitchcrew and can interrupt active work. Hide it to keep working in the background.'
            : 'Shutting down can interrupt active work. Minimize to keep Pitchcrew running.',
          buttons: ['Shut down', mac ? 'Hide Pitchcrew' : 'Minimize', 'Cancel'],
          signal,
          defaultId: 1,
          cancelId: 2,
          noLink: true,
        })
        .then(({ response }) => {
          if (
            signal.aborted ||
            created.isDestroyed() ||
            quitting ||
            updates?.isInstalling() ||
            handedOff
          )
            return;
          if (response === 0) app.quit();
          if (response === 1) {
            if (mac) app.hide();
            else created.minimize();
          }
        })
        .catch((error: unknown) => console.error('Could not confirm shutdown.', error))
        .finally(() => {
          prompt = undefined;
        });
      return;
    }
    if (browserCloseReady || !nativeBrowsers?.hasGuests?.()) return;
    event.preventDefault();
    if (browserClosePending) return;
    browserClosePending = true;
    void nativeBrowsers
      .closeGuests()
      .catch((error: unknown) => {
        console.error('Native browser cleanup failed.', error);
        if (hiddenSmoke) app.exit(1);
      })
      .then(() => {
        browserCloseReady = true;
        if (!created.isDestroyed()) created.close();
      });
  });
  return { window: created, smokeReady: installSmokeCheck(created, appIcon, startupPage) };
};

/** Loads the app into a window once the daemon and the native services are ready. */
const openApp = (target: BrowserWindow) => {
  const origin = new URL(url).origin;
  openedWindows.add(target);
  nativeBrowsers?.dom.install(target);
  installExternalNavigation(target, origin);
  installEditing(target.webContents, origin);
  target.webContents.on('did-finish-load', () => void nativeBrowsers?.register().catch(() => {}));
  if (!startupTimingInstalled) {
    startupTimingInstalled = true;
    installStartupTiming(target, origin, () => daemonMarks.readyMs);
  }
  return target.loadURL(url);
};

/**
 * The update is confirmed and the daemon stopped: browser guests close, and only then does the
 * window leave the workspace for the startup page in update mode.
 */
const handOffUpdate = async (version: string) => {
  await nativeBrowsers?.closeGuests();
  const target = window;
  if (!boot || !target || target !== bootWindow || target.isDestroyed()) return;
  handedOff = true;
  boot.restart({ id: 'update', detail: `Version ${version}` });
  await target.loadURL(startupPage);
};

/** The install failed after the handoff: back to the workspace once the daemon is ready again. */
const handBackUpdate = async (failure: string | null) => {
  const target = window;
  if (!handedOff || !boot || !target || target.isDestroyed()) return;
  if (!failure) {
    try {
      await target.loadURL(url);
      handedOff = false;
      return;
    } catch (error) {
      failure = `The workspace did not open again (${String(error)}). Reopen Pitchcrew.`;
    }
  }
  // The error shows on the startup page; when that page cannot load either, in a dialog.
  const shown =
    target.webContents.getURL() === startupPage ||
    (await target.loadURL(startupPage).then(
      () => true,
      () => false,
    ));
  if (shown) boot.fail(failure);
  else dialog.showErrorBox('Pitchcrew could not reopen', failure);
};

/** A version whose app loaded becomes current; everything older is cleaned up in the background. */
const finishVersionStart = async (info: BootstrapInfo) => {
  let committed = false;
  try {
    committed = commitVersion(info);
    recordUpdateEvent('committed', { version: info.version, committed });
  } catch (error) {
    console.error('Could not record the running version.', error);
  }
  // Only the version every entry point starts may delete the others or name itself installed.
  if (!committed) return;
  await removeOtherVersions(info).then(
    (result) => recordUpdateEvent('cleanup', result),
    (error: unknown) => console.error('Could not remove other versions.', error),
  );
  await writeDisplayVersion(info).then(
    (written) => recordUpdateEvent('display-version', { written }),
    (error: unknown) => console.error('Could not update the installed version entry.', error),
  );
};

const releasePage = 'https://github.com/HitBox38/PitchCrew/releases';

app.setName('Pitchcrew');
const desktopCheckFile = process.env.PITCHCREW_SMOKE_FILE ?? process.env.PITCHCREW_E2E_FILE;
const hiddenSmoke = !!desktopCheckFile && process.env.PITCHCREW_SMOKE_VISIBLE !== '1';
if (hiddenSmoke && process.platform === 'darwin') app.setActivationPolicy('accessory');
if (desktopCheckFile) app.setPath('userData', dirname(desktopCheckFile));
let url = process.env.PITCHCREW_URL ?? 'http://127.0.0.1:4417';
if (new URL(url).hostname !== '127.0.0.1')
  throw new Error('Pitchcrew only opens its loopback daemon.');
const startupPage = new URL('./startup/index.html', import.meta.url).href;
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let window: BrowserWindow | null = null;
const openedWindows = new WeakSet<BrowserWindow>();
let nativeBrowsers: Awaited<ReturnType<typeof startNativeBrowsers>> | undefined;
let daemonReady = !app.isPackaged;
let startupTimingInstalled = false;
let updates: Awaited<ReturnType<typeof registerDesktopUpdates>> | undefined;
let boot: ReturnType<typeof installBootPage> | undefined;
/** Whether the window left the workspace for the startup page to install an update. */
let handedOff = false;
let bootWindow: BrowserWindow | undefined;
const appIcon = nativeImage.createFromPath(
  fileURLToPath(new URL('../assets/icon.png', import.meta.url)),
);
// Keep these colours in sync with the renderer's paper and ink tokens.
const chromeColors = {
  light: { color: '#f2f1ec', symbolColor: '#2b2d31' },
  dark: { color: '#1a1b1e', symbolColor: '#e9e7e1' },
};
// The boot page has no device preferences. The workspace sends its saved choice on mount.
let askOnClose = false;
const fromWorkspace = (event: Electron.IpcMainEvent) =>
  !!window &&
  event.sender === window.webContents &&
  !!event.senderFrame &&
  event.senderFrame === window.webContents.mainFrame &&
  new URL(event.senderFrame.url).origin === new URL(url).origin;
ipcMain.on('pitchcrew:ask-on-close', (event, enabled: unknown) => {
  if (typeof enabled === 'boolean' && fromWorkspace(event)) askOnClose = enabled;
});
ipcMain.on('pitchcrew:theme', (event, theme: unknown, source: unknown) => {
  if (
    !window ||
    !fromWorkspace(event) ||
    (theme !== 'light' && theme !== 'dark') ||
    (source !== 'system' && source !== 'light' && source !== 'dark')
  )
    return;
  nativeTheme.themeSource = source;
  window.setBackgroundColor(chromeColors[theme].color);
  if (process.platform !== 'darwin') window.setTitleBarOverlay(chromeColors[theme]);
});
if (primaryInstance)
  void app
    .whenReady()
    .then(async () => {
      if (process.platform === 'darwin') app.dock?.setIcon(appIcon);
      if (updateE2E) {
        const info = bootstrapInfo();
        recordUpdateEvent('started', {
          version: info?.version ?? app.getVersion(),
          outcome: info?.outcome ?? null,
        });
      }
      // The window and its local startup page come first; every later step reports to it.
      const startup = createWindow();
      const page = installBootPage(startup.window, startupPage);
      boot = page;
      bootWindow = startup.window;
      await runStartup({
        showStartupPage: () => startup.window.loadURL(startupPage),
        prepare: async () => {
          if (app.isPackaged)
            url = await startPackagedDaemon(process.resourcesPath, (phase) => {
              markDaemonPhase(phase);
              page.phase(phase);
              recordUpdateEvent('phase', { id: phase.id });
            });
          finishDaemonMarks();
          page.phase({ id: 'updates' });
          updates = await registerDesktopUpdates(
            () => window,
            () => new URL(url).origin,
            handOffUpdate,
            handBackUpdate,
          );
          daemonReady = true;
          page.phase({ id: 'permissions' });
          installDesktopPermissions(
            session.defaultSession,
            () => window,
            () => new URL(url).origin,
          );
          page.phase({ id: 'browsers' });
          nativeBrowsers = await startNativeBrowsers(
            () => window,
            () => new URL(url).origin,
          );
          page.phase({ id: 'open' });
          await startup.smokeReady;
        },
        openApp: async () => {
          if (!startup.window.isDestroyed()) await openApp(startup.window);
        },
      });
      const info = bootstrapInfo();
      // The updated app is running: remove the resources its Windows installer moved aside.
      if (app.isPackaged && process.platform === 'win32') void removeOldResources(process.execPath);
      if (info) void finishVersionStart(info);
      if (updateE2E) {
        const version = info?.version ?? app.getVersion();
        recordUpdateEvent('usable', { version, outcome: info?.outcome ?? null });
        if (updateE2E.from === version)
          for (const step of updateE2E.steps) {
            recordUpdateEvent('step', { step });
            if (step !== 'wait') await updates?.actions[step]();
            else
              while (!existsSync(updateE2E.go))
                await new Promise((resolve) => setTimeout(resolve, 250));
          }
      }
    })
    .catch((error: unknown) => {
      const info = bootstrapInfo();
      // A trial that failed before opening the board restarts into the previous version.
      let rolledBack = false;
      try {
        rolledBack = rollBackTrial(info);
      } catch (rollbackError) {
        // The trial stays recorded; the next start decides again. Report the startup failure.
        console.error('Could not record the failed update.', rollbackError);
      }
      if (rolledBack) {
        recordUpdateEvent('rolled-back', { version: info?.version, error: String(error) });
        app.relaunch();
        app.quit();
        return;
      }
      let message = error instanceof Error ? error.message : String(error);
      if (info && existsSync(boardOpenedFile(info.resources, info.version)))
        message += `\n\nPitchcrew ${info.version} already opened your board, so it cannot go back to an earlier version. Reinstall ${info.version} from ${releasePage}. Your data stays in its folder.`;
      recordUpdateEvent('failed', { version: info?.version ?? null, message });
      boot?.fail(message);
      if (hiddenSmoke) {
        console.error('Pitchcrew smoke startup failed:', error);
        app.exit(1);
        return;
      }
      dialog.showErrorBox('Pitchcrew could not start', message);
      app.quit();
    });
let maintenanceQuitApproved = false;
let quitting = false;
let checkingMaintenanceQuit = false;
let browserQuitReady = false;
let browserQuitPending = false;
app.on('before-quit', (event) => {
  const ownsDaemon = app.isPackaged
    ? ownsPackagedDaemon()
    : process.env.PITCHCREW_OWNS_DAEMON === '1';
  if (ownsDaemon && !maintenanceQuitApproved && !updates?.isInstalling()) {
    event.preventDefault();
    if (checkingMaintenanceQuit) return;
    checkingMaintenanceQuit = true;
    void waitForRuntimeUpdates(new URL(url).origin, window).then((proceed) => {
      checkingMaintenanceQuit = false;
      if (proceed) {
        maintenanceQuitApproved = true;
        app.quit();
      }
    });
    return;
  }
  if (!browserQuitReady && nativeBrowsers?.hasGuests?.()) {
    event.preventDefault();
    if (browserQuitPending) return;
    browserQuitPending = true;
    void nativeBrowsers
      .closeGuests()
      .catch((error: unknown) => {
        console.error('Native browser cleanup failed.', error);
        if (hiddenSmoke) app.exit(1);
      })
      .then(() => {
        browserQuitReady = true;
        app.quit();
      });
    return;
  }
  quitting = true;
  void nativeBrowsers?.closeGuests();
  if (!updates?.isInstalling()) stopPackagedDaemon();
});
app.on('second-instance', () => {
  if (hiddenSmoke) return;
  window?.restore();
  window?.focus();
});
app.on('activate', () => {
  if (daemonReady && !BrowserWindow.getAllWindows().length) void openApp(createWindow().window);
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
