import { app, dialog } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  boardOpenedFile,
  installedVersions,
  payloadRoot,
  planBoot,
  readState,
  versionsFolder,
  withStateLock,
  writeState,
  type BootstrapInfo,
  type ShellId,
} from '@pitchcrew/orchestrator/install-versions';

/**
 * The only code in the Windows app archive. It picks the installed version under the version
 * state's lock and hands over to that version's desktop main process, which owns everything else.
 */
const desktopCheckFile = process.env.PITCHCREW_SMOKE_FILE ?? process.env.PITCHCREW_E2E_FILE;
// The single-instance lock lives in userData, so checks set it before taking the lock.
if (desktopCheckFile) app.setPath('userData', dirname(desktopCheckFile));
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  const resources = process.resourcesPath;
  const installed = JSON.parse(readFileSync(join(app.getAppPath(), 'shell.json'), 'utf8')) as {
    shell: ShellId;
    baked: string;
    uninstallKey?: string;
  };
  const { shell } = installed;
  // Set once this start recorded a trial attempt, so the next start rolls back on its own.
  let attempted = false;
  try {
    if (!existsSync(versionsFolder(resources))) throw new Error('No installed version found.');
    // A failed trial's daemon that the login task still runs is stopped by the next launcher.
    // A per-machine install this user cannot write boots the planned version without recording it.
    const plan = withStateLock(resources, (writable) => {
      const result = planBoot({
        state: readState(resources),
        baked: installed.baked,
        installed: installedVersions(resources, shell),
        boardOpened: (version) => existsSync(boardOpenedFile(resources, version)),
        now: () => new Date().toISOString(),
      });
      if (writable && result.write) {
        writeState(resources, result.write);
        attempted = result.outcome === 'trial';
      }
      return result;
    });
    const info: BootstrapInfo = {
      resources,
      version: plan.version,
      shell,
      outcome: plan.outcome,
      uninstallKey: installed.uninstallKey ?? null,
    };
    Object.assign(globalThis, { pitchcrewBootstrap: info });
    await import(
      pathToFileURL(join(payloadRoot(resources, plan.version), 'desktop', 'dist', 'main.mjs')).href
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Checks report the failure rather than start an app process outside their harness.
    if (desktopCheckFile) console.error('Pitchcrew could not start:', error);
    // A trial that cannot even load: the relaunch rolls back to the previous version.
    else if (attempted) app.relaunch();
    else
      dialog.showErrorBox(
        'Pitchcrew could not start',
        `${message}\n\nReinstall Pitchcrew from https://github.com/HitBox38/PitchCrew/releases. Your data stays in its folder.`,
      );
    app.exit(1);
  }
}
