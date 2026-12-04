import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// Electron's fs treats app.asar as a folder and holds it open, so it can never remove it; its
// original-fs is the plain one. Tests run in Node, where node:fs is already plain.
const fs: typeof import('node:fs') = createRequire(import.meta.url)(
  process.versions.electron ? 'original-fs' : 'node:fs',
);

/** Where the Windows installer moves the previous version's resources while it updates. */
export const oldResourcesPath = (executable: string) => `${dirname(executable)}.update-old`;

/** The installer writes this into resources just before it moves them aside (installer.nsh). */
export const backupMarker = '.pitchcrew-update-backup';

/**
 * Removes the previous version's resources after the updated app started. Only the installer's own
 * backup is removed: a plain folder, never a link, holding its marker, never a folder someone else
 * made there, such as an old workspace. Files still in use stay until the next start, and the
 * marker goes last, so a partly removed backup is still recognized then.
 */
export const removeOldResources = async (executable: string) => {
  const path = oldResourcesPath(executable);
  const stats = await fs.promises.lstat(path).catch(() => null);
  if (!stats?.isDirectory() || stats.isSymbolicLink() || !fs.existsSync(join(path, backupMarker)))
    return false;
  let left = false;
  for (const entry of await fs.promises.readdir(path).catch(() => []))
    if (entry !== backupMarker)
      await fs.promises.rm(join(path, entry), { recursive: true, force: true }).catch(() => {
        left = true;
      });
  if (!left) await fs.promises.rm(path, { recursive: true, force: true }).catch(() => {});
  return true;
};
