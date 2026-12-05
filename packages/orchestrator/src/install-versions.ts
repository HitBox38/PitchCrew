import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Bumped whenever the contract between the installed shell and a version payload changes. */
export const bootstrapContract = 1;

/** What a payload needs from the shell that runs it; a payload runs only on an equal shell. */
export interface ShellId {
  platform: string;
  arch: string;
  electron: string;
  bun: string;
  bootstrapContract: number;
  /**
   * SHA-256 of what the installer freezes and a side-by-side update never replaces (the bootstrap
   * with the version rules it bundles, the forwarder, Bun's config and the uninstaller's sources),
   * so changing any of them sends a release through the installer.
   */
  code: string;
}

/** `resources\versions\state.json`: the version every entry point starts. */
export interface VersionsState {
  current?: string;
  trial?: { version: string; commit: string; attempt: number };
  failed?: { version: string; at: string };
}

/** What the bootstrap hands the versioned desktop main process. */
export interface BootstrapInfo {
  resources: string;
  version: string;
  shell: ShellId;
  outcome: BootPlan['outcome'];
  uninstallKey: string | null;
}

/** Set by the Windows bootstrap before it imports a versioned desktop main process. */
export const bootstrapInfo = () =>
  (globalThis as { pitchcrewBootstrap?: BootstrapInfo }).pitchcrewBootstrap ?? null;

export const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const versionsFolder = (resources: string) => join(resources, 'versions');
export const payloadRoot = (resources: string, version: string) =>
  join(resources, 'versions', version, 'runtime');
/** Written by a version's daemon just before it first opens the board. */
export const boardOpenedFile = (resources: string, version: string) =>
  join(resources, 'versions', version, '.board-opened');

export const sameShell = (a: ShellId | null | undefined, b: ShellId | null | undefined) =>
  !!a &&
  !!b &&
  a.platform === b.platform &&
  a.arch === b.arch &&
  a.electron === b.electron &&
  a.bun === b.bun &&
  a.bootstrapContract === b.bootstrapContract &&
  a.code === b.code;

const json = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

export const readShell = (path: string) => {
  const value = json(path) as { shell?: ShellId } | null;
  return value?.shell ?? null;
};

/** A missing or damaged state file reads as null: nothing in it can be trusted. */
export const parseState = (value: unknown): VersionsState | null => {
  if (!value || typeof value !== 'object') return null;
  const { current, trial, failed } = value as Record<string, unknown>;
  const state: VersionsState = {};
  if (current !== undefined) {
    if (typeof current !== 'string' || !versionPattern.test(current)) return null;
    state.current = current;
  }
  if (trial !== undefined) {
    const t = trial as Record<string, unknown> | null;
    if (
      !t ||
      typeof t.version !== 'string' ||
      !versionPattern.test(t.version) ||
      typeof t.commit !== 'string' ||
      !Number.isInteger(t.attempt)
    )
      return null;
    state.trial = { version: t.version, commit: t.commit, attempt: t.attempt as number };
  }
  if (failed && typeof failed === 'object') {
    const f = failed as Record<string, unknown>;
    if (typeof f.version === 'string' && typeof f.at === 'string')
      state.failed = { version: f.version, at: f.at };
  }
  return state;
};

export const readState = (resources: string) =>
  parseState(json(join(versionsFolder(resources), 'state.json')));

/** Versions whose payload is complete and was built for this shell, newest first. */
export const installedVersions = (resources: string, shell: ShellId) => {
  let names: string[] = [];
  try {
    names = readdirSync(versionsFolder(resources));
  } catch {
    return [];
  }
  return names
    .filter((name) => versionPattern.test(name))
    .filter((name) => {
      const root = payloadRoot(resources, name);
      return (
        existsSync(join(root, 'desktop', 'dist', 'main.mjs')) &&
        existsSync(join(root, 'dist', 'cli.js')) &&
        sameShell(readShell(join(root, 'shell.json')), shell)
      );
    })
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
};

export interface BootFacts {
  state: VersionsState | null;
  baked: string;
  installed: readonly string[];
  boardOpened(version: string): boolean;
  now(): string;
}

export interface BootPlan {
  version: string;
  write?: VersionsState;
  outcome: 'current' | 'fallback' | 'trial' | 'committed' | 'rolled-back';
}

/**
 * The trial rule. A trial's first start counts as an attempt; a later start commits forward when
 * that version opened the board, and rolls back otherwise. Rollback never crosses a board open.
 */
export const planBoot = (facts: BootFacts): BootPlan => {
  const usable = (version: string | undefined): version is string =>
    !!version && facts.installed.includes(version);
  const fallback = usable(facts.baked) ? facts.baked : (facts.installed[0] ?? facts.baked);
  const { state } = facts;
  if (!state) return { version: fallback, outcome: 'fallback' };
  const current = usable(state.current) ? state.current : fallback;
  const { trial } = state;
  // A current version whose payload is gone is replaced by the one that runs instead.
  if (!trial)
    return usable(state.current)
      ? { version: current, outcome: 'current' }
      : { version: current, write: { current }, outcome: 'fallback' };
  const rollback: BootPlan = {
    version: current,
    write: { current, failed: { version: trial.version, at: facts.now() } },
    outcome: 'rolled-back',
  };
  if (facts.boardOpened(trial.version))
    return usable(trial.version)
      ? { version: trial.version, write: { current: trial.version }, outcome: 'committed' }
      : // Opened the board but its payload is gone: never go back across a board open.
        { version: trial.version, outcome: 'committed' };
  if (!usable(trial.version)) return rollback;
  if (trial.attempt < 1)
    return {
      version: trial.version,
      write: { ...state, trial: { ...trial, attempt: trial.attempt + 1 } },
      outcome: 'trial',
    };
  return rollback;
};

/**
 * Whether a version may open the board: the trial, the current version, or any version of an
 * installation without a state. A rolled-back or replaced version may not, and neither may a trial
 * whose start cannot be recorded (a process that cannot write the versions folder), since a
 * rollback could then cross its board open.
 */
export const mayOpenBoard = (state: VersionsState | null, version: string, recordable = true) =>
  !state ||
  (state.trial?.version === version
    ? recordable
    : state.current
      ? state.current === version
      : state.failed?.version !== version);

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Whether this user can write the versions folder; a per-machine install usually cannot. */
const writable = (folder: string) => {
  const probe = join(folder, `.probe-${process.pid}`);
  try {
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
    return true;
  } catch (error) {
    if (['EPERM', 'EACCES', 'EROFS'].includes((error as NodeJS.ErrnoException).code ?? ''))
      return false;
    throw error;
  }
};

/**
 * Runs `change` holding the version state's lock: an immediate transaction on an empty SQLite
 * file, which the OS releases if its process dies. A versions folder this user cannot write runs
 * `change(false)` without the lock: nobody but an elevated installer can change it.
 */
export const withStateLock = <T>(resources: string, change: (writable: boolean) => T): T => {
  const folder = versionsFolder(resources);
  if (!writable(folder)) return change(false);
  const lock = new DatabaseSync(join(folder, 'state-lock.sqlite'), { timeout: 10_000 });
  try {
    try {
      lock.exec('BEGIN IMMEDIATE');
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5)
        throw new Error('The version state is locked by another start.');
      throw error;
    }
    return change(true);
  } finally {
    // Closing ends the transaction, which releases the lock.
    lock.close();
  }
};

/** Writes a complete file beside the state, then renames it over: readers see old or new. */
export const writeState = (resources: string, state: VersionsState) => {
  const file = join(versionsFolder(resources), 'state.json');
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(state));
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(temporary, file);
      return;
    } catch (error) {
      // A reader can hold the file for a moment on Windows.
      if (attempt > 20) {
        rmSync(temporary, { force: true });
        throw error;
      }
      pause(25);
    }
  }
};

/**
 * Changes the state under its lock; `change` returns null to leave it as it is. A folder this user
 * cannot write changes nothing and returns null.
 */
export const updateState = (
  resources: string,
  change: (state: VersionsState | null) => VersionsState | null,
) =>
  withStateLock(resources, (canWrite) => {
    const next = canWrite ? change(readState(resources)) : null;
    if (next) writeState(resources, next);
    return next;
  });
