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
} from './versions/state.ts';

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
  const port = Number(process.env.PITCHCREW_PORT ?? 4417);
  // A trial daemon that is already answering (started by the login task) joins the trial instead
  // of being rolled back underneath; its own start decides the outcome.
  const answering = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(1000),
  })
    .then((response) => response.json() as Promise<{ app?: string; version?: string }>)
    .catch(() => null);
  try {
    if (!existsSync(versionsFolder(resources))) throw new Error('No installed version found.');
    const plan = withStateLock(resources, () => {
      const state = readState(resources);
      const joined =
        !!state?.trial &&
        answering?.app === 'pitchcrew' &&
        answering.version === state.trial.version;
      const result = planBoot({
        state,
        baked: installed.baked,
        installed: installedVersions(resources, shell),
        boardOpened: (version) => joined || existsSync(boardOpenedFile(resources, version)),
        now: () => new Date().toISOString(),
      });
      // Joining a running trial is not yet a commit: the trial's own start records the outcome.
      if (joined && result.outcome === 'committed')
        return { version: result.version, outcome: 'trial' as const };
      if (result.write) writeState(resources, result.write);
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
    if (desktopCheckFile) console.error('Pitchcrew could not start:', error);
    else
      dialog.showErrorBox(
        'Pitchcrew could not start',
        `${message}\n\nReinstall Pitchcrew from https://github.com/HitBox38/PitchCrew/releases. Your data stays in its folder.`,
      );
    app.exit(1);
  }
}
