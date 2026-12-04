import { lstat, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Where the Windows installer moves the previous version's resources while it updates. */
export const oldResourcesPath = (executable: string) => `${dirname(executable)}.update-old`;

/**
 * Removes the previous version's resources after the updated app started. Only a plain folder is
 * removed, never a link; files still in use stay until the next start.
 */
export const removeOldResources = async (executable: string) => {
  const path = oldResourcesPath(executable);
  const stats = await lstat(path).catch(() => null);
  if (!stats?.isDirectory() || stats.isSymbolicLink()) return false;
  await rm(path, { recursive: true, force: true }).catch(() => {});
  return true;
};
