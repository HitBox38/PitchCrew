import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { antigravityCli } from '../src/antigravity-cli/index.ts';
import { findRuntimeExecutable } from '../src/maintenance/installation.ts';
import { runtimeCommand, withRuntimeExecutables } from '../src/process/executable.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

vi.mock('../src/process.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/process.ts')>()),
  // Capture the command at the launch boundary without starting a chat.
  runCliText: async (command: string) =>
    JSON.stringify({ reply: runtimeCommand(command, []).file }),
}));

const binaryName = process.platform === 'win32' ? 'agy.exe' : 'antigravity';
const managedDirectory = join('tools', 'antigravity-acp', `${process.platform}-${process.arch}`);
let home: string;
let installation: string;
let pathBin: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'pitchcrew-antigravity-'));
  pathBin = join(home, 'bin');
  const t3Home = join(home, 't3-home');
  installation = join(t3Home, managedDirectory);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('LOCALAPPDATA', join(home, 'local'));
  vi.stubEnv('T3CODE_HOME', t3Home);
  vi.stubEnv('PATH', pathBin);
});

afterEach(async () => {
  await cleanup();
  await rm(home, { force: true, recursive: true });
});

const installBinary = async (directory: string, name: string) => {
  await mkdir(directory, { recursive: true });
  const binary = join(directory, name);
  await link(process.execPath, binary).catch(() => copyFile(process.execPath, binary));
  return binary;
};

const activateRelease = async (releaseId: string) => {
  const directory = join(installation, 'versions', releaseId);
  const binary = await installBinary(directory, binaryName);
  await writeFile(
    join(directory, '.install-complete.json'),
    JSON.stringify({
      releaseId,
      version: process.versions.node,
      executable: { name: binaryName, bytes: (await stat(binary)).size },
    }),
  );
  await writeFile(join(installation, 'active.json'), JSON.stringify({ releaseId }));
  return binary;
};

const chatExecutable = async () => {
  const context = await contextFor('antigravity-cli');
  const result = await antigravityCli.chat({ ...context, card: null, messages: [] });
  return result.reply;
};

it('uses the active T3 Code installation for detection and chat and follows release changes', async () => {
  const first = await activateRelease('a'.repeat(64));
  expect(await antigravityCli.detect()).toMatchObject({
    available: true,
    version: process.version,
  });
  expect(await findRuntimeExecutable('agy')).toBe(first);
  expect(await chatExecutable()).toBe(first);

  const next = await activateRelease('b'.repeat(64));
  expect(await findRuntimeExecutable('agy')).toBe(next);
  expect(await chatExecutable()).toBe(next);
});

it('prefers PATH and explicit workspace executables over the T3 Code installation', async () => {
  await activateRelease('c'.repeat(64));
  const pathBinary = await installBinary(pathBin, process.platform === 'win32' ? 'agy.exe' : 'agy');
  expect(await findRuntimeExecutable('agy')).toBe(pathBinary);
  expect(await chatExecutable()).toBe(pathBinary);

  await withRuntimeExecutables({ 'antigravity-cli': process.execPath }, async () => {
    expect(await findRuntimeExecutable('agy')).toBe(process.execPath);
    expect(await chatExecutable()).toBe(process.execPath);
  });
});

it('ignores incomplete or malformed active releases', async () => {
  vi.stubEnv('T3CODE_HOME', undefined);
  installation = join(home, '.t3', managedDirectory);
  const complete = await activateRelease('a'.repeat(64));
  expect(await findRuntimeExecutable('agy')).toBe(complete);
  const releaseId = 'd'.repeat(64);
  await activateRelease(releaseId);
  await rm(join(installation, 'versions', releaseId, '.install-complete.json'));
  expect(await findRuntimeExecutable('agy')).toBeNull();
  expect((await antigravityCli.detect()).available).toBe(false);

  await writeFile(join(installation, 'active.json'), '{');
  expect(await findRuntimeExecutable('agy')).toBeNull();
});

it('ignores a linked release directory even when its manifest matches', async () => {
  const release = dirname(await activateRelease('e'.repeat(64)));
  const target = join(home, 'elsewhere');
  await rename(release, target);
  await symlink(target, release, process.platform === 'win32' ? 'junction' : 'dir');
  expect(await findRuntimeExecutable('agy')).toBeNull();
});
