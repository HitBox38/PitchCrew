import { closeSync, existsSync, fsyncSync, openSync } from 'node:fs';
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
 * Records, before the board opens, that this version opened it. The desktop updater never rolls
 * back to an older version once this exists, because older versions cannot read what a newer one
 * writes. Under the version state's lock, a version the state no longer names refuses instead,
 * even one that opened the board before, so a rollback can never cross a board open.
 */
export const markBoardOpened = () => {
  if (!installResources || !payloadVersion) return;
  const resources = installResources;
  const version = payloadVersion;
  withStateLock(resources, (writable) => {
    const marker = boardOpenedFile(resources, version);
    if (!mayOpenBoard(readState(resources), version, writable || existsSync(marker)))
      throw new Error(
        `Pitchcrew ${version} is not the installed version this start may use, so it does not open the board.`,
      );
    if (writable && !existsSync(marker)) {
      // Synced before the board opens: a board migration may follow, and rollback must see it.
      const descriptor = openSync(marker, 'w');
      try {
        fsyncSync(descriptor);
      } finally {
        closeSync(descriptor);
      }
      if (process.platform !== 'win32') {
        const folder = openSync(dirname(marker), 'r');
        try {
          fsyncSync(folder);
        } finally {
          closeSync(folder);
        }
      }
    }
  });
};
