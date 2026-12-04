import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const isOutside = (root: string, directory: string): boolean => {
  const repoRelative = relative(root, directory);
  return isAbsolute(repoRelative) || repoRelative === '..' || repoRelative.startsWith(`..${sep}`);
};

/** Resolve existing ancestors even when the data directory has not been created yet. */
const physicalPath = (path: string): string => {
  let ancestor = resolve(path);
  const missing: string[] = [];
  for (;;) {
    try {
      return resolve(realpathSync(ancestor), ...missing.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      missing.push(basename(ancestor));
      ancestor = parent;
    }
  }
};

/** Keep mutable application data outside the repository, including filesystem aliases. */
export const assertDataDirectoryOutsideRepository = (
  root: string,
  directory: string,
  boundaryMessage = 'PITCHCREW_HOME must be outside the repository.',
): void => {
  if (!isOutside(root, directory)) throw new Error(boundaryMessage);
  let physicalRoot: string;
  let physicalDirectory: string;
  try {
    physicalRoot = physicalPath(root);
    physicalDirectory = physicalPath(directory);
  } catch (error) {
    throw new Error(`${boundaryMessage} Could not verify its physical location.`, { cause: error });
  }
  if (!isOutside(physicalRoot, physicalDirectory)) throw new Error(boundaryMessage);
};

/**
 * Updates replace versions and move the installation's resources aside, so data inside the
 * installation, or its update-old sibling, would leave with an old version.
 */
export const assertDataDirectoryOutsideInstall = (resources: string, directory: string): void => {
  const install = dirname(resolve(resources));
  for (const root of [install, `${install}.update-old`])
    assertDataDirectoryOutsideRepository(
      root,
      directory,
      'PITCHCREW_HOME must be outside the Pitchcrew installation folder. Move the data folder elsewhere and set PITCHCREW_HOME to it.',
    );
};
