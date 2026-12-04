import { existsSync } from 'node:fs';
import { lstat, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Where the Windows installer moves the previous version's resources while it updates. */
export const oldResourcesPath = (executable: string) => `${dirname(executable)}.update-old`;

/**
 * Removes the previous version's resources after the updated app started. Only a plain folder
 * holding the app archive the installer moved is removed: never a link, and never a folder someone
 * else made there, such as an old workspace. Files still in use stay until the next start.
 */
export const removeOldResources = async (executable: string) => {
  const path = oldResourcesPath(executable);
  const stats = await lstat(path).catch(() => null);
  if (!stats?.isDirectory() || stats.isSymbolicLink() || !existsSync(join(path, 'app.asar')))
    return false;
  await rm(path, { recursive: true, force: true }).catch(() => {});
  return true;
};
