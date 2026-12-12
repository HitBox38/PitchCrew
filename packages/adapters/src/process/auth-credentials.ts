import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, realpath, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { runtimeConnectionDirectory } from './runtime-connection.ts';

const credentialLimit = 64 * 1024;
interface CredentialFile {
  bytes: Buffer;
  digest: string;
}
interface CredentialGate {
  /** Runs and model reads using the workspace sign-in; they never wait for one another. */
  readers: number;
  runs: number;
  /** Sign-in, sign-out and credential replacement. */
  writers: number;
  waiting: Set<() => void>;
}
const gates = new Map<string, CredentialGate>();
const cancelled = () => new Error('Run cancelled while waiting for native authentication.');
const failure = () =>
  new Error('The workspace Grok sign-in cannot be read safely. Sign out and sign in again.');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const gateKey = (directory: string) => {
  const key = resolve(directory);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};
const gateFor = (key: string) => {
  let gate = gates.get(key);
  if (!gate) gates.set(key, (gate = { readers: 0, runs: 0, writers: 0, waiting: new Set() }));
  return gate;
};
const settle = (key: string, gate: CredentialGate) => {
  if (!gate.writers) for (const wake of [...gate.waiting]) wake();
  if (!gate.readers && !gate.writers && !gate.waiting.size) gates.delete(key);
};

/** Locally authored and safe to show: a sign-in change would race the refresh tokens of active runs. */
export class GrokSignInInUseError extends Error {
  constructor(runs: number) {
    super(
      runs
        ? `${runs} Grok ${runs === 1 ? 'run is' : 'runs are'} using this sign-in. Wait for ${runs === 1 ? 'it' : 'them'} to finish or stop ${runs === 1 ? 'it' : 'them'}, then try again.`
        : 'Grok is reading its model list with this sign-in. Try again in a moment.',
    );
    this.name = 'GrokSignInInUseError';
  }
}

/**
 * Shared hold on the workspace sign-in. Holders run in parallel and Grok coordinates its own
 * refreshes; a holder waits only while a sign-in, sign-out or credential replacement is open.
 */
const withCredentialRead = async <T>(
  key: string,
  run: boolean,
  signal: AbortSignal | undefined,
  onWait: (() => void) | undefined,
  action: () => Promise<T>,
): Promise<T> => {
  signal?.throwIfAborted();
  const gate = gateFor(key);
  const enter = () => {
    gate.readers++;
    if (run) gate.runs++;
  };
  if (!gate.writers) enter();
  else {
    onWait?.();
    await new Promise<void>((resolveWait, reject) => {
      const abort = () => {
        gate.waiting.delete(wake);
        settle(key, gate);
        reject(cancelled());
      };
      // Counted synchronously on wake so a new writer cannot start between wake and admission.
      const wake = () => {
        if (gate.writers) return;
        gate.waiting.delete(wake);
        signal?.removeEventListener('abort', abort);
        enter();
        resolveWait();
      };
      gate.waiting.add(wake);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  try {
    signal?.throwIfAborted();
    return await action();
  } finally {
    gate.readers--;
    if (run) gate.runs--;
    settle(key, gate);
  }
};

/**
 * Exclusive hold for an operation that writes the workspace sign-in. It never waits: with runs or
 * model reads using the sign-in it is refused, so a running Grok cannot write an old account back.
 */
export const holdGrokCredentialWrite = (directory: string | undefined): (() => void) => {
  if (!directory) return () => {};
  const key = gateKey(directory),
    gate = gateFor(key);
  if (gate.readers) {
    const error = new GrokSignInInUseError(gate.runs);
    settle(key, gate);
    throw error;
  }
  gate.writers++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    gate.writers--;
    settle(key, gate);
  };
};

/** Only the server-owned workspace auth home is eligible; ambient user files are never read. */
const privateBase = async (create: boolean): Promise<string | undefined> => {
  const configured = runtimeConnectionDirectory();
  if (!configured) return undefined;
  if (
    !isAbsolute(configured) ||
    basename(configured) !== 'grok' ||
    basename(dirname(configured)) !== 'runtime-auth'
  )
    throw failure();
  try {
    const parent = dirname(configured);
    if (create) await mkdir(parent, { recursive: true, mode: 0o700 });
    const parentInfo = await lstat(parent);
    if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw failure();
    if (create) await mkdir(configured, { recursive: true, mode: 0o700 });
    const info = await lstat(configured);
    if (!info.isDirectory() || info.isSymbolicLink()) throw failure();
    const parentReal = await realpath(parent),
      actual = await realpath(configured);
    if (dirname(actual) !== parentReal) throw failure();
    if (create) {
      await chmod(parent, 0o700);
      await chmod(configured, 0o700);
    }
    return actual;
  } catch (error) {
    if (!create && error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return undefined;
    throw failure();
  }
};

const readCredentials = async (base: string): Promise<CredentialFile | undefined> => {
  const path = join(base, 'auth.json');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const before = await lstat(path);
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1 ||
      before.size > credentialLimit
    )
      throw failure();
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.size > credentialLimit
    )
      throw failure();
    await handle.chmod(0o600);
    const buffer = Buffer.alloc(credentialLimit + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > credentialLimit) throw failure();
    const bytes = buffer.subarray(0, bytesRead);
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure();
    if (!Object.keys(value).length) return undefined;
    if (
      Object.values(value).some(
        (entry) => !entry || typeof entry !== 'object' || Array.isArray(entry),
      )
    )
      throw failure();
    return { bytes, digest: digest(bytes) };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw failure();
  } finally {
    await handle?.close();
  }
};

// A running Grok may atomically replace auth.json between the identity checks; one re-read rides it out.
const readSettledCredentials = (base: string) =>
  readCredentials(base).catch(() => readCredentials(base));

export const workspaceGrokCredentialState = async (): Promise<
  'missing' | 'present' | 'invalid'
> => {
  try {
    const base = await privateBase(false);
    return base && (await readSettledCredentials(base)) ? 'present' : 'missing';
  } catch {
    return 'invalid';
  }
};

const assertOwnedHome = async (base: string, home: string) => {
  const currentBase = await realpath(base),
    current = await realpath(home);
  const info = await lstat(home);
  if (
    currentBase !== base ||
    current !== resolve(home) ||
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    dirname(current) !== currentBase ||
    !basename(current).startsWith('.run-') ||
    !current.startsWith(currentBase + sep)
  )
    throw failure();
  return current;
};
const cleanOwnedHome = async (base: string, home: string) => {
  const current = await assertOwnedHome(base, home);
  await rm(current, { recursive: true, force: true });
};

const safeActionFailure = (
  error: unknown,
  ...credentials: Array<CredentialFile | undefined>
): Error => {
  let message = error instanceof Error ? error.message : 'Grok did not complete its operation.';
  for (const credential of credentials)
    if (credential) {
      const redact = (value: unknown, name = ''): void => {
        if (
          typeof value === 'string' &&
          value &&
          (value.length >= 4 || /key|token|secret|password|credential/i.test(name))
        )
          message = message.replaceAll(value, '[redacted]');
        else if (value && typeof value === 'object')
          Object.entries(value).forEach(([key, child]) => redact(child, key));
      };
      redact(JSON.parse(credential.bytes.toString('utf8')));
    }
  return Object.assign(
    new Error(message),
    error instanceof Error && 'code' in error
      ? {
          code: error.code,
          ...('exitCode' in error && typeof error.exitCode === 'number'
            ? { exitCode: error.exitCode }
            : {}),
          ...('signal' in error && typeof error.signal === 'string'
            ? { signal: error.signal }
            : {}),
        }
      : {},
  );
};

const isolatedModelRead = async <T>(action: (home: string) => Promise<T>): Promise<T> => {
  const base = await realpath(tmpdir()),
    home = await mkdtemp(join(base, '.run-grok-models-'));
  let result: T | undefined, error: unknown;
  try {
    await chmod(home, 0o700);
    result = await action(home);
  } catch (failure) {
    error = failure instanceof Error ? failure : new Error('Grok model discovery failed.');
  }
  try {
    await cleanOwnedHome(base, home);
  } catch {
    error ??= new Error('The private Grok model discovery folder could not be cleaned up.');
  }
  if (error) throw error;
  return result as T;
};

/**
 * OAuth-backed operations run in parallel, each in a disposable private home beside the workspace
 * sign-in with GROK_AUTH_PATH naming its auth.json, so Grok coordinates refreshes across processes
 * itself and nothing is copied. API-key runs keep their independent run homes. Credentials never
 * enter a job run folder.
 */
export const withWorkspaceGrokCredentials = async <T>(
  fallbackHome: string | undefined,
  signal: AbortSignal | undefined,
  action: (home: string | undefined, authPath?: string) => Promise<T>,
  /** Called once if the operation must wait for a sign-in change to finish. */
  onWait?: () => void,
): Promise<T> => {
  signal?.throwIfAborted();
  const configured = runtimeConnectionDirectory();
  if (!configured) return fallbackHome ? action(fallbackHome) : isolatedModelRead(action);
  const base = await privateBase(!fallbackHome);
  const candidate = base ? await readSettledCredentials(base) : undefined;
  if (!candidate && fallbackHome) return action(fallbackHome);
  if (!base) return action(fallbackHome);
  const execute = async (): Promise<T> => {
    signal?.throwIfAborted();
    if ((await privateBase(false)) !== base) throw failure();
    const original = candidate ? await readSettledCredentials(base) : undefined;
    if (!original && fallbackHome) return await action(fallbackHome);
    const home = await mkdtemp(join(base, '.run-'));
    let result: T | undefined, actionFailure: Error | undefined;
    try {
      await chmod(home, 0o700);
      signal?.throwIfAborted();
      try {
        result = await action(home, original ? join(base, 'auth.json') : undefined);
      } catch (error) {
        let current: CredentialFile | undefined;
        try {
          current = await readSettledCredentials(base);
        } catch {
          /* A failed file read is reported below; credential data never enters diagnostics. */
        }
        // Grok may have rotated the token during the run; redact the old and the current values.
        actionFailure = safeActionFailure(error, original, current);
      }
    } catch {
      actionFailure = signal?.aborted ? cancelled() : failure();
    }
    try {
      await cleanOwnedHome(base, resolve(home));
    } catch {
      actionFailure ??= new Error(
        'The private Grok operation folder could not be cleaned up. Check workspace storage before continuing.',
      );
    }
    if (actionFailure) throw actionFailure;
    return result as T;
  };
  return candidate
    ? withCredentialRead(gateKey(configured), !!fallbackHome, signal, onWait, execute)
    : execute();
};
