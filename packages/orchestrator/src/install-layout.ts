import { existsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardOpenedFile, mayOpenBoard, readState, withStateLock } from './install-versions.ts';

/** The runtime this code runs from: the bundle's root, or the repository in a checkout. */
export const payloadRoot = resolve(
  fileURLToPath(new URL(process.env.PITCHCREW_BUNDLE ? '../' : '../../../', import.meta.url)),
);

/**
 * A Windows versioned payload (`resources\versions\<v>\runtime`, marked by its shell.json) runs
 * behind the stable shell runtime (`resources\runtime`). The shell's Bun, Bun config and forwarder
 * keep the login task, pasted MCP configs and the launcher on the same paths across updates.
 */
export const versionedPayload =
  !!process.env.PITCHCREW_BUNDLE && existsSync(join(payloadRoot, 'shell.json'));

/** The installation's `resources` folder when this is a versioned payload. */
export const installResources = versionedPayload ? resolve(payloadRoot, '../../..') : null;

/** The version folder this payload runs from, when this is a versioned payload. */
export const payloadVersion = installResources ? basename(dirname(payloadRoot)) : null;

/** Where stable entry points live; the payload itself outside a versioned installation. */
export const shellRoot = installResources ? join(installResources, 'runtime') : payloadRoot;

/**
 * Records, before the board first opens, that this version opened it. The desktop updater never
 * rolls back to an older version once this exists, because older versions cannot read what a
 * newer one writes. Under the version state's lock, a version that was rolled back or replaced
 * meanwhile refuses instead, so a rollback can never cross a board open.
 */
export const markBoardOpened = () => {
  if (!installResources || !payloadVersion) return;
  const resources = installResources;
  const version = payloadVersion;
  withStateLock(resources, (writable) => {
    const marker = boardOpenedFile(resources, version);
    if (existsSync(marker)) return;
    if (!mayOpenBoard(readState(resources), version))
      throw new Error(
        `Pitchcrew ${version} is no longer the installed version, so it does not open the board.`,
      );
    // A folder this user cannot write never holds a trial, so there is nothing to roll back.
    if (writable) writeFileSync(marker, '');
  });
};
