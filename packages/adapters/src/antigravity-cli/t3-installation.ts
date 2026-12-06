import { constants } from 'node:fs';
import { access, lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { asRecord } from '../activity/native-tools.ts';

const readManifest = async (path: string) => {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 8192) return null;
  return asRecord(JSON.parse(await readFile(path, 'utf8')));
};

/** T3 Code pins its bundled CLI with an active release pointer and a completed-install manifest. */
export const findT3Antigravity = async (): Promise<string | null> => {
  const home = homedir();
  const configured = process.env.T3CODE_HOME?.trim() || join(home, '.t3');
  const base = resolve(configured.replace(/^~(?:[\\/]|$)/, () => home + sep));
  const directory = join(base, 'tools', 'antigravity-acp', `${process.platform}-${process.arch}`);
  try {
    if (!(await lstat(directory)).isDirectory()) return null;
    const active = await readManifest(join(directory, 'active.json'));
    const id = active?.releaseId;
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return null;
    const versions = join(directory, 'versions');
    const release = join(versions, id);
    if (!(await lstat(versions)).isDirectory() || !(await lstat(release)).isDirectory())
      return null;
    const manifest = await readManifest(join(release, '.install-complete.json'));
    const recorded = asRecord(manifest?.executable);
    const name = process.platform === 'win32' ? 'agy.exe' : 'antigravity';
    if (
      manifest?.releaseId !== id ||
      typeof manifest.version !== 'string' ||
      !manifest.version.trim() ||
      recorded?.name !== name
    )
      return null;
    const executable = join(release, name);
    const file = await lstat(executable);
    if (!file.isFile() || file.size === 0 || file.size !== recorded.bytes) return null;
    await access(executable, constants.X_OK);
    return executable;
  } catch {
    return null;
  }
};
