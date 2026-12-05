import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, test } from 'vitest';
import {
  commitVersion,
  removeOtherVersions,
  rollBackTrial,
  uninstallsFrom,
} from '../src/versions/commit.ts';
import {
  bootstrapContract,
  readState,
  writeState,
  type BootstrapInfo,
} from '@pitchcrew/orchestrator/install-versions';

let resources: string;
const info = (overrides: Partial<BootstrapInfo> = {}): BootstrapInfo => ({
  resources,
  version: '1.1.0',
  shell: {
    platform: 'win32',
    arch: 'x64',
    electron: '44.11.1',
    bun: '1.4.4',
    bootstrapContract,
    code: 'a'.repeat(64),
  },
  outcome: 'trial',
  uninstallKey: null,
  ...overrides,
});
const trial = { version: '1.1.0', commit: 'b'.repeat(40), attempt: 1 };
beforeEach(async () => {
  resources = await mkdtemp(join(tmpdir(), 'pitchcrew-versions-'));
  await mkdir(join(resources, 'versions'));
});
afterEach(() => rm(resources, { recursive: true, force: true }));

it('commits the running version once its app loaded', () => {
  writeState(resources, { current: '1.0.0', trial });
  expect(commitVersion(info())).toBe(true);
  expect(readState(resources)).toEqual({ current: '1.1.0' });
  expect(commitVersion(info())).toBe(true);
  // Another trial was written meanwhile: this version is not the one every entry point starts.
  writeState(resources, { current: '1.0.0', trial: { ...trial, version: '1.2.0' } });
  expect(commitVersion(info())).toBe(false);
  expect(readState(resources)?.trial?.version).toBe('1.2.0');
  // Another user's desktop committed a newer version since this one booted: never move it back.
  writeState(resources, { current: '1.2.0' });
  expect(commitVersion(info())).toBe(false);
  expect(readState(resources)).toEqual({ current: '1.2.0' });
});

it('rolls a trial back only before its daemon opened the board', async () => {
  writeState(resources, { current: '1.0.0', trial });
  expect(rollBackTrial(info({ outcome: 'current' }))).toBe(false);
  expect(rollBackTrial(info())).toBe(true);
  expect(readState(resources)).toMatchObject({ current: '1.0.0', failed: { version: '1.1.0' } });
  expect(readState(resources)?.trial).toBeUndefined();
  writeState(resources, { current: '1.0.0', trial });
  await mkdir(join(resources, 'versions', '1.1.0'));
  await writeFile(join(resources, 'versions', '1.1.0', '.board-opened'), '');
  expect(rollBackTrial(info())).toBe(false);
  expect(readState(resources)?.trial).toEqual(trial);
});

it('deletes other versions and leftover stages, and keeps the state', async () => {
  for (const name of ['1.0.0', '1.1.0', '.stage-1.2.0', '.delete-0.9.0-1'])
    await mkdir(join(resources, 'versions', name, 'runtime'), { recursive: true });
  await writeFile(join(resources, 'versions', '.stage-1.2.0.tar.gz'), '');
  writeState(resources, { current: '1.1.0' });
  const result = await removeOtherVersions(info());
  expect(result.kept).toEqual([]);
  expect(await readdir(join(resources, 'versions'))).toEqual([
    '1.1.0',
    'state-lock.sqlite',
    'state.json',
  ]);
});

it('keeps the versions the state names and stages a live process is filling', async () => {
  // Another desktop's process, still filling its stage.
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const filling = `.stage-1.3.0-${other.pid}`;
    const ended = `.stage-1.3.0-999999`;
    for (const name of ['1.0.0', '1.1.0', '1.2.0', filling, ended])
      await mkdir(join(resources, 'versions', name, 'runtime'), { recursive: true });
    await writeFile(join(resources, 'versions', `${filling}.tar.gz`), '');
    // The state changed after this version committed: a new trial was switched to.
    writeState(resources, { current: '1.1.0', trial: { ...trial, version: '1.2.0' } });
    const result = await removeOtherVersions(info());
    expect(result.removed.sort()).toEqual([ended, '1.0.0']);
    expect(await readdir(join(resources, 'versions'))).toEqual([
      filling,
      `${filling}.tar.gz`,
      '1.1.0',
      '1.2.0',
      'state-lock.sqlite',
      'state.json',
    ]);
  } finally {
    other.kill();
  }
});

test.skipIf(process.platform !== 'win32')(
  'writes the installed version only to the entry of this exact installation',
  () => {
    const install = 'D:\\Apps\\Pitchcrew';
    expect(
      uninstallsFrom('"D:\\Apps\\Pitchcrew\\Uninstall Pitchcrew.exe" /currentuser', install),
    ).toBe(true);
    expect(
      uninstallsFrom('"d:\\apps\\pitchcrew\\Uninstall Pitchcrew.exe" /allusers', install),
    ).toBe(true);
    expect(
      uninstallsFrom('"D:\\Apps\\Pitchcrew Test\\Uninstall Pitchcrew.exe" /currentuser', install),
    ).toBe(false);
    expect(uninstallsFrom('D:\\Apps\\Pitchcrew\\Uninstall Pitchcrew.exe', install)).toBe(false);
  },
);

test.skipIf(process.platform !== 'win32')(
  'keeps a version whose file is in use and deletes it at a later start',
  async () => {
    const file = join(resources, 'versions', '1.0.0', 'runtime', 'better_sqlite3.node');
    await mkdir(join(resources, 'versions', '1.0.0', 'runtime'), { recursive: true });
    await writeFile(file, '');
    // Opened without delete sharing, like a mapped native module.
    const holder = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'Read'); 'held'; [Console]::In.ReadLine()`,
      ],
      { env: { ...process.env, HELD: file }, windowsHide: true },
    );
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    try {
      expect((await removeOtherVersions(info())).kept).toEqual(['1.0.0']);
      expect(await readdir(join(resources, 'versions'))).toContain('1.0.0');
    } finally {
      holder.stdin.end('\n');
      await new Promise((resolve) => holder.once('exit', resolve));
    }
    expect((await removeOtherVersions(info())).removed).toEqual(['1.0.0']);
  },
  30_000,
);
