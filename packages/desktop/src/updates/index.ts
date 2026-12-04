import { waitForRuntimeUpdates } from '../runtime-maintenance.ts';
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import type { AppUpdater, LoginHandler } from 'electron-updater';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkGitHubRelease } from '@pitchcrew/orchestrator/release-check';
import { canUpdatePackagedDaemon, packagedLayout, requestDaemonUpdate } from '../packaged.ts';
import {
  bootstrapInfo,
  readState,
  withStateLock,
  writeState,
  type BootstrapInfo,
} from '@pitchcrew/orchestrator/install-versions';
import { createDesktopUpdater, type SideBySideUpdates, type UpdateDriver } from './controller.ts';
import { recordUpdateEvent, updateE2E } from './e2e.ts';
import { trustedUpdateSender, updateChannels } from './ipc.ts';
import {
  acceptsManifest,
  fetchManifest,
  demoteStage,
  manifestName,
  promoteStage,
  stageRuntime,
  type RuntimeManifest,
} from './stage.ts';

const disabledReason = async () => {
  if (!app.isPackaged) return 'Source launches use the release page to update.';
  if (process.env.PITCHCREW_SMOKE_FILE || process.env.PITCHCREW_UPDATE_CHECKS === '0')
    return 'Installation update checks are disabled.';
  if (process.platform === 'darwin')
    return 'This unsigned Mac build uses manual installation from the release page.';
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    const type = await readFile(join(process.resourcesPath, 'package-type'), 'utf8').catch(
      () => '',
    );
    if (type.trim() !== 'deb')
      return 'Use an installed AppImage or Debian package to update in the app.';
  }
  if (!canUpdatePackagedDaemon())
    return 'Close the separately running daemon and reopen Pitchcrew to update in the app.';
  return null;
};

const releases = 'https://github.com/HitBox38/PitchCrew/releases';
const api = 'https://api.github.com/repos/HitBox38/PitchCrew';
// Only the isolated end-to-end harness may point updates at its loopback release server.
const e2eFeed = process.env.PITCHCREW_E2E_FILE ? process.env.PITCHCREW_UPDATE_FEED : undefined;
const loopbackFeed = e2eFeed && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(e2eFeed) ? e2eFeed : null;
const feed = loopbackFeed ?? releases;
const fetcher: typeof fetch = loopbackFeed
  ? (input, init) => fetch(String(input).replace(api, `${loopbackFeed}/api`), init)
  : fetch;

/** The pinned build of the last check; downloads never follow a later release. */
let pinned: string | null = null;

/** Resolves a validated SHA release before each check so a later release cannot change the download. */
const updateDriver = (info: BootstrapInfo | null): UpdateDriver => {
  const require = createRequire(
    join(packagedLayout(process.resourcesPath).runtime, 'package.json'),
  );
  const updater = require('electron-updater') as {
    autoUpdater: AppUpdater;
    NsisUpdater: new (options?: null, app?: object) => AppUpdater;
  };
  let autoUpdater = updater.autoUpdater;
  if (info) {
    const { ElectronAppAdapter } = require('electron-updater/out/ElectronAppAdapter') as {
      ElectronAppAdapter: new () => object;
    };
    const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor') as {
      ElectronHttpExecutor: new (login: LoginHandler) => object;
    };
    // The app archive keeps the version the installer wrote; updates compare with the payload's.
    const adapter = Object.create(new ElectronAppAdapter(), {
      version: { get: () => info.version },
    }) as object;
    autoUpdater = new updater.NsisUpdater(null, adapter);
    // electron-updater leaves a custom adapter without HTTP (meant for tests); give it the default.
    const owner = autoUpdater;
    Object.assign(owner, {
      httpExecutor: new ElectronHttpExecutor((auth, callback) =>
        owner.emit('login', auth, callback),
      ),
    });
  }
  autoUpdater.on('error', (error: unknown) =>
    recordUpdateEvent('driver-error', { error: String(error).slice(0, 500) }),
  );
  const check = autoUpdater.checkForUpdates.bind(autoUpdater);
  autoUpdater.checkForUpdates = async () => {
    const { latest } = await checkGitHubRelease(null, fetcher, AbortSignal.timeout(10_000)).catch(
      (error: unknown) => {
        recordUpdateEvent('release-error', { error: String(error).slice(0, 500) });
        throw error;
      },
    );
    pinned = latest.commit;
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: `${feed}/download/build-${latest.commit}/`,
      channel: `latest-${process.arch}`,
      useMultipleRangeRequest: false,
    });
    return check();
  };
  return autoUpdater;
};

/** Stages a release beside the running version and restarts into it as a trial. */
const sideBySide = (info: BootstrapInfo): SideBySideUpdates => {
  const manifests = new Map<string, RuntimeManifest>();
  const base = (commit: string) => `${feed}/download/build-${commit}/`;
  return {
    accepts: async (version) => {
      const commit = pinned;
      if (!commit) {
        recordUpdateEvent('manifest-unpinned', { version });
        return false;
      }
      const manifest = await fetchManifest(
        `${base(commit)}${manifestName(version, process.arch)}`,
        fetcher,
        AbortSignal.timeout(10_000),
      );
      const accepted = acceptsManifest(manifest, { ...info, version, commit });
      recordUpdateEvent('manifest', { version, accepted });
      if (accepted) manifests.set(version, manifest!);
      return accepted;
    },
    stage: async (version, progress) => {
      const manifest = manifests.get(version);
      if (!manifest) throw new Error('No staged release.');
      await stageRuntime({
        resources: info.resources,
        manifest,
        url: `${base(manifest.commit)}${manifest.file}`,
        fetcher,
        progress,
      });
    },
    switch: (version) => {
      const manifest = manifests.get(version)!;
      withStateLock(info.resources, (writable) => {
        if (!writable) throw new Error('This installation cannot be updated in place.');
        const state = readState(info.resources);
        // Another start (another user's desktop) moved the installation on since this one booted.
        if (state && (state.trial || state.current !== info.version))
          throw new Error('Pitchcrew was updated from another window. Reopen Pitchcrew.');
        // The verified payload is in place before the state names it, so no start ever picks a
        // trial whose files are missing or left over from an earlier attempt.
        promoteStage(info.resources, version);
        try {
          writeState(info.resources, {
            current: info.version,
            trial: { version, commit: manifest.commit, attempt: 0 },
          });
        } catch (error) {
          // Back to a stage, so Restart to update can retry; else cleanup removes it later.
          try {
            demoteStage(info.resources, version);
          } catch {}
          throw error;
        }
      });
      recordUpdateEvent('switch', { from: info.version, to: version });
      app.relaunch();
      app.quit();
    },
  };
};

export const registerDesktopUpdates = async (
  getWindow: () => BrowserWindow | null,
  origin: () => string,
  /** After the daemon stopped: closes browser guests and shows the startup page in update mode. */
  handOff: (version: string) => Promise<void> = async () => {},
  /** After a failed install: the workspace again once the daemon serves, else the failure. */
  handBack: (failure: string | null) => Promise<void> = async () => {},
) => {
  let installing = false;
  let reason = await disabledReason();
  let driver: UpdateDriver | null = null;
  const info = process.platform === 'win32' ? bootstrapInfo() : null;
  if (!reason) {
    try {
      driver = updateDriver(info);
    } catch (error) {
      recordUpdateEvent('updater-error', { error: String(error) });
      reason = 'The updater is unavailable. Download the release manually.';
    }
  }
  recordUpdateEvent('updater', { reason, bootstrap: Boolean(info), driver: Boolean(driver) });
  const updates = createDesktopUpdater({
    version: info?.version ?? app.getVersion(),
    disabledReason: reason,
    driver,
    sideBySide: info && driver ? sideBySide(info) : null,
    emit: (state) => {
      recordUpdateEvent('state', { status: state.status, percent: state.downloadPercent });
      getWindow()?.webContents.send(updateChannels.changed, state);
    },
    confirm: async (version) => {
      const window = getWindow();
      if (!window) return false;
      if (updateE2E) return true;
      const result = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'Install Pitchcrew update',
        message: `Install version ${version} and restart Pitchcrew?`,
        detail:
          'Running agents will be interrupted. Your board, chats, profile and packets will be kept.',
        buttons: ['Cancel', 'Install and restart'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return result.response === 1;
    },
    prepare: async (version) => {
      if (!(await waitForRuntimeUpdates(origin(), getWindow())))
        throw new Error('Restart cancelled while finishing runtime maintenance.');
      await requestDaemonUpdate('prepare-update', version);
      await handOff(version);
    },
    recover: async () => {
      installing = false;
      try {
        await requestDaemonUpdate('recover-update');
      } catch (error) {
        await handBack(
          'Installation failed and the daemon could not restart. Reopen Pitchcrew to recover.',
        );
        throw error;
      }
      await handBack(null);
    },
    installing: () => {
      installing = true;
    },
  });
  const actions = {
    state: updates.getState,
    check: updates.check,
    download: updates.download,
    install: updates.install,
  };
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(updateChannels[name as keyof typeof actions], (event, ...args: unknown[]) => {
      const window = getWindow();
      if (!window || args.length || !trustedUpdateSender(event, window.webContents, origin()))
        throw new Error('Update action denied.');
      return action();
    });
  }
  return { isInstalling: () => installing, actions };
};
