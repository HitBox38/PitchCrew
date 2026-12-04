import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  readShell,
  sameShell,
  versionPattern,
  versionsFolder,
  type ShellId,
} from '@pitchcrew/orchestrator/install-versions';

/** `Pitchcrew-<v>-win-<arch>-runtime.json`, published beside the installer of the same build. */
export interface RuntimeManifest {
  version: string;
  commit: string;
  shell: ShellId;
  /** The Chromium folder name the payload expects in the shared `resources\browsers`. */
  browsers: string;
  file: string;
  sha512: string;
  size: number;
  /** Archive entries, for extraction progress. */
  entries: number;
}

export type StageStep = 'downloading' | 'verifying' | 'staging';

const namePattern = /^[\w.-]{1,128}$/;
const manifestLimit = 64_000;

/** Validates a downloaded manifest field by field; anything unexpected is null. */
export const parseManifest = (value: unknown): RuntimeManifest | null => {
  if (!value || typeof value !== 'object') return null;
  const m = value as Record<string, unknown>;
  const shell = m.shell as Record<string, unknown> | null;
  const valid =
    typeof m.version === 'string' &&
    versionPattern.test(m.version) &&
    typeof m.commit === 'string' &&
    /^[a-f0-9]{40}$/.test(m.commit) &&
    typeof m.browsers === 'string' &&
    namePattern.test(m.browsers) &&
    typeof m.file === 'string' &&
    namePattern.test(m.file) &&
    m.file.endsWith('.tar.gz') &&
    typeof m.sha512 === 'string' &&
    /^[A-Za-z0-9+/]{86}==$/.test(m.sha512) &&
    Number.isSafeInteger(m.size) &&
    (m.size as number) > 0 &&
    Number.isSafeInteger(m.entries) &&
    (m.entries as number) > 0 &&
    !!shell &&
    typeof shell.platform === 'string' &&
    typeof shell.arch === 'string' &&
    typeof shell.electron === 'string' &&
    typeof shell.bun === 'string' &&
    Number.isInteger(shell.bootstrapContract) &&
    typeof shell.code === 'string' &&
    /^[0-9a-f]{64}$/.test(shell.code);
  return valid ? (value as RuntimeManifest) : null;
};

export const manifestName = (version: string, arch: string) =>
  `Pitchcrew-${version}-win-${arch}-runtime.json`;

/**
 * Whether this release can switch side by side: the pinned release's version and commit, the same
 * shell, its Chromium already installed and a writable versions folder. Anything else is the
 * installer's job.
 */
export const acceptsManifest = (
  manifest: RuntimeManifest | null,
  expected: { version: string; commit: string; shell: ShellId; resources: string },
) => {
  if (!manifest) return false;
  if (manifest.version !== expected.version || manifest.commit !== expected.commit) return false;
  if (!sameShell(manifest.shell, expected.shell)) return false;
  if (!existsSync(join(expected.resources, 'browsers', manifest.browsers))) return false;
  // Per-machine installs under Program Files are not writable without elevation.
  const stage = stagePaths(expected.resources, manifest.version).folder;
  try {
    mkdirSync(stage, { recursive: true });
    rmSync(stage, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
};

/** Named for this process: cleanup at a later start removes stages no process is filling. */
const stagePaths = (resources: string, version: string) => ({
  folder: join(versionsFolder(resources), `.stage-${version}-${process.pid}`),
  archive: join(versionsFolder(resources), `.stage-${version}-${process.pid}.tar.gz`),
});

const sha512 = async (file: string) => {
  const hash = createHash('sha512');
  await pipeline(createReadStream(file), hash);
  return hash.digest('base64');
};

/** Fetches a small JSON document, capped while it reads; null on any failure. */
export const fetchManifest = async (url: string, fetcher: typeof fetch, signal: AbortSignal) => {
  try {
    const response = await fetcher(url, { signal, redirect: 'follow' });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }
    let text = '';
    let bytes = 0;
    const decoder = new TextDecoder();
    for await (const chunk of Readable.fromWeb(
      response.body as import('node:stream/web').ReadableStream,
    )) {
      bytes += (chunk as Uint8Array).byteLength;
      // Leaving the loop cancels the rest of the body.
      if (bytes > manifestLimit) return null;
      text += decoder.decode(chunk as Uint8Array, { stream: true });
    }
    return parseManifest(JSON.parse(text + decoder.decode()));
  } catch {
    return null;
  }
};

const extract = (archive: string, folder: string, entries: number, progress: (n: number) => void) =>
  new Promise<void>((resolve, reject) => {
    // Default flags refuse absolute paths and `..`; `-P` would allow them.
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    const child = spawn(tar, ['-xvf', archive, '-C', folder], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let seen = 0;
    let rest = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      seen += lines.length;
      progress(Math.min(seen / entries, 1));
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`The update could not be unpacked (${code}).`)),
    );
  });

/**
 * Downloads, checks and unpacks a version beside the running one. It writes only
 * `versions\.stage-<v>-<pid>*` and executes nothing it downloaded. The stage is not a version any
 * start picks until `promoteStage` names it after the user confirmed the restart.
 */
export const stageRuntime = async (options: {
  resources: string;
  manifest: RuntimeManifest;
  url: string;
  fetcher: typeof fetch;
  progress(step: StageStep, fraction: number): void;
  /** How long the download may receive nothing before it fails; shorter in tests. */
  stallMs?: number;
}) => {
  const { resources, manifest, progress } = options;
  const { folder, archive } = stagePaths(resources, manifest.version);
  // A verified archive from an earlier attempt whose unpacking failed is reused.
  const earlier = (await stat(archive).catch(() => null))?.size === manifest.size;
  if (earlier) progress('verifying', 0);
  const kept = earlier && (await sha512(archive)) === manifest.sha512;
  if (!kept) {
    progress('downloading', 0);
    // A feed that stops sending fails the download instead of holding the update button.
    const stalled = new AbortController();
    const idle = setTimeout(
      () => stalled.abort(new Error('The update download stalled.')),
      options.stallMs ?? 60_000,
    );
    const hash = createHash('sha512');
    let received = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        idle.refresh();
        received += chunk.length;
        if (received > manifest.size) {
          done(new Error('The update download is larger than its release says.'));
          return;
        }
        hash.update(chunk);
        progress('downloading', received / manifest.size);
        done(null, chunk);
      },
    });
    try {
      const response = await options.fetcher(options.url, {
        redirect: 'follow',
        signal: stalled.signal,
      });
      if (!response.ok || !response.body) throw new Error('The update download failed.');
      await pipeline(
        Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
        meter,
        createWriteStream(archive),
        { signal: stalled.signal },
      );
      progress('verifying', 1);
      if (received !== manifest.size || hash.digest('base64') !== manifest.sha512)
        throw new Error('The update download did not match its checksum.');
    } catch (error) {
      await rm(archive, { force: true });
      throw stalled.signal.aborted ? stalled.signal.reason : error;
    } finally {
      clearTimeout(idle);
    }
  }
  progress('staging', 0);
  await rm(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  try {
    await extract(archive, folder, manifest.entries, (fraction) => progress('staging', fraction));
    const runtime = join(folder, 'runtime');
    const build = JSON.parse(readFileSync(join(runtime, 'build-info.json'), 'utf8')) as {
      commit?: string;
    };
    const metadata = JSON.parse(readFileSync(join(runtime, 'package.json'), 'utf8')) as {
      version?: string;
    };
    if (
      build.commit !== manifest.commit ||
      metadata.version !== manifest.version ||
      !sameShell(readShell(join(runtime, 'shell.json')), manifest.shell) ||
      !existsSync(join(runtime, 'desktop', 'dist', 'main.mjs')) ||
      !existsSync(join(runtime, 'dist', 'cli.js'))
    )
      throw new Error('The unpacked update does not match its release.');
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
  await rm(archive, { force: true });
};

/**
 * Makes this process's verified stage the payload of its version. Runs under the version state's
 * lock, before the state names the version as a trial.
 */
export const promoteStage = (resources: string, version: string) => {
  const target = join(versionsFolder(resources), version);
  // A leftover folder of the same version (an earlier failed trial) is replaced, never merged;
  // cleanup at the next start deletes it.
  if (existsSync(target))
    renameSync(target, join(versionsFolder(resources), `.delete-${version}-${Date.now()}`));
  renameSync(stagePaths(resources, version).folder, target);
};

/** Turns a promoted payload the state never named back into this process's stage, for a retry. */
export const demoteStage = (resources: string, version: string) =>
  renameSync(join(versionsFolder(resources), version), stagePaths(resources, version).folder);
