import { execFile } from 'node:child_process';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  boardOpenedFile,
  readState,
  updateState,
  versionPattern,
  versionsFolder,
  withStateLock,
  writeState,
  type BootstrapInfo,
  type VersionsState,
} from '@pitchcrew/orchestrator/install-versions';

/**
 * Whether the state still names the version this start booted: the bootstrap leaves it as the
 * current version or the trial. Anything else means another start (another user's desktop) moved
 * the installation on since, and this one must not move it back.
 */
export const stillNamed = (state: VersionsState | null, version: string) =>
  !state || (state.trial ? state.trial.version === version : state.current === version);

/**
 * After this version's app document loaded, it becomes the version every entry point starts.
 * True once it is; false while the state names another version or this user cannot write it.
 */
export const commitVersion = (info: BootstrapInfo) =>
  withStateLock(info.resources, (writable) => {
    const state = readState(info.resources);
    if (!writable || !stillNamed(state, info.version)) return false;
    if (state?.current !== info.version || state.trial || state.failed)
      writeState(info.resources, { current: info.version });
    return true;
  });

/**
 * A trial that failed before its daemon opened the board goes back to the current version. Once
 * the board was opened there is no going back: older versions cannot read what it wrote.
 */
export const rollBackTrial = (info: BootstrapInfo | null) => {
  if (info?.outcome !== 'trial') return false;
  // Under the lock: the daemon writes its marker under the same lock, so one of them wins.
  return !!updateState(info.resources, (state) =>
    state?.trial?.version === info.version &&
    !existsSync(boardOpenedFile(info.resources, info.version))
      ? {
          ...(state.current && { current: state.current }),
          failed: { version: info.version, at: new Date().toISOString() },
        }
      : null,
  );
};

/** Whether a stage's process is still alive: another user's desktop may be filling it. */
const filling = (name: string) => {
  const pid = Number(/^\.stage-.+-(\d+)(?:\.tar\.gz)?$/.exec(name)?.[1]);
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Deletes every other version and leftover stage. Under the state's lock, so a version the state
 * still names and a stage a live process is filling stay. A folder with a file in use cannot be
 * renamed aside, so it stays until a later start.
 */
export const removeOtherVersions = async (info: BootstrapInfo) => {
  const folder = versionsFolder(info.resources);
  const removed: string[] = [];
  const kept: string[] = [];
  const doomed: [name: string, path: string][] = [];
  withStateLock(info.resources, (writable) => {
    if (!writable) return;
    const state = readState(info.resources);
    const named = [info.version, state?.current, state?.trial?.version];
    for (const name of readdirSync(folder)) {
      if (named.includes(name) || filling(name)) continue;
      if (!(versionPattern.test(name) || /^\.(?:stage|delete)-/.test(name))) continue;
      if (name.startsWith('.delete-')) {
        doomed.push([name, join(folder, name)]);
        continue;
      }
      const aside = join(folder, `.delete-${name}-${Date.now()}`);
      try {
        renameSync(join(folder, name), aside);
        doomed.push([name, aside]);
      } catch {
        kept.push(name);
      }
    }
  });
  for (const [name, path] of doomed)
    await rm(path, { recursive: true, force: true }).then(
      () => removed.push(name),
      () => kept.push(name),
    );
  return { removed, kept };
};

const run = promisify(execFile);

/** Whether an uninstall entry's `"<folder>\Uninstall Pitchcrew.exe" /args` names `install`. */
export const uninstallsFrom = (uninstallString: string, install: string) => {
  const executable = /^\s*"([^"]+)"/.exec(uninstallString)?.[1];
  return (
    !!executable && resolve(dirname(executable)).toLowerCase() === resolve(install).toLowerCase()
  );
};

/** Shows this version in Installed apps, in the uninstall entry of this installation only. */
export const writeDisplayVersion = async (info: BootstrapInfo) => {
  if (!info.uninstallKey) return false;
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const install = dirname(info.resources);
  for (const hive of ['HKCU', 'HKLM']) {
    const key = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${info.uninstallKey}`;
    const query = (value: string) =>
      run(reg, ['query', key, '/v', value], { windowsHide: true }).then(
        ({ stdout }) => stdout,
        () => '',
      );
    const uninstall = /UninstallString\s+REG_SZ\s+(.+)/.exec(await query('UninstallString'))?.[1];
    if (!uninstall || !uninstallsFrom(uninstall, install)) continue;
    if (
      (await query('DisplayVersion')).match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1] === info.version
    )
      return true;
    await run(reg, ['add', key, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', info.version, '/f'], {
      windowsHide: true,
    });
    return true;
  }
  return false;
};
