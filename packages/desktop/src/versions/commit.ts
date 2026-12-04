import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import {
  boardOpenedFile,
  updateState,
  versionPattern,
  versionsFolder,
  type BootstrapInfo,
} from '@pitchcrew/orchestrator/install-versions';

/** After this version's app document loaded, it becomes the version every entry point starts. */
export const commitVersion = (info: BootstrapInfo) =>
  updateState(info.resources, (state) => {
    if (state?.trial && state.trial.version !== info.version) return null;
    if (state?.current === info.version && !state.trial && !state.failed) return null;
    return { current: info.version };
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

/**
 * Deletes every other version and leftover stage. A folder with a file in use cannot be renamed
 * aside, so it stays until a later start.
 */
export const removeOtherVersions = async (info: BootstrapInfo) => {
  const folder = versionsFolder(info.resources);
  const removed: string[] = [];
  const kept: string[] = [];
  for (const name of await readdir(folder).catch(() => [] as string[])) {
    if (name === info.version || !(versionPattern.test(name) || /^\.(?:stage|delete)-/.test(name)))
      continue;
    let target = join(folder, name);
    if (!name.startsWith('.delete-')) {
      const aside = join(folder, `.delete-${name}-${Date.now()}`);
      try {
        await rename(target, aside);
        target = aside;
      } catch {
        kept.push(name);
        continue;
      }
    }
    await rm(target, { recursive: true, force: true }).then(
      () => removed.push(name),
      () => kept.push(name),
    );
  }
  return { removed, kept };
};

const run = promisify(execFile);

/** Shows this version in Installed apps, in the uninstall entry of this installation only. */
export const writeDisplayVersion = async (info: BootstrapInfo) => {
  if (!info.uninstallKey) return false;
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const install = dirname(info.resources).toLowerCase();
  for (const hive of ['HKCU', 'HKLM']) {
    const key = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${info.uninstallKey}`;
    const query = (value: string) =>
      run(reg, ['query', key, '/v', value], { windowsHide: true }).then(
        ({ stdout }) => stdout,
        () => '',
      );
    if (!(await query('UninstallString')).toLowerCase().includes(install)) continue;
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
