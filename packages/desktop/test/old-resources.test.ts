import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { backupMarker, oldResourcesPath, removeOldResources } from '../src/old-resources.ts';

let directory: string;
let executable: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pitchcrew-old-resources-'));
  executable = join(directory, 'Pitchcrew', 'Pitchcrew.exe');
  await mkdir(join(directory, 'Pitchcrew'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

it('removes the backup the installer moved beside the installation', async () => {
  const old = oldResourcesPath(executable);
  expect(old).toBe(join(directory, 'Pitchcrew.update-old'));
  await mkdir(join(old, 'runtime'), { recursive: true });
  await writeFile(join(old, backupMarker), '');
  await writeFile(join(old, 'runtime', 'file.txt'), 'old');
  expect(await removeOldResources(executable)).toBe(true);
  await expect(readFile(join(old, 'runtime', 'file.txt'))).rejects.toThrow();
  await expect(readFile(join(old, backupMarker))).rejects.toThrow();
});

it('keeps a folder the installer did not move there, even one holding an app archive', async () => {
  const old = oldResourcesPath(executable);
  await mkdir(join(old, 'workspace'), { recursive: true });
  await writeFile(join(old, 'app.asar'), 'another app');
  await writeFile(join(old, 'workspace', 'pitchcrew.db'), 'board');
  expect(await removeOldResources(executable)).toBe(false);
  expect(await readFile(join(old, 'workspace', 'pitchcrew.db'), 'utf8')).toBe('board');
});

it('does nothing when there is no folder', async () => {
  expect(await removeOldResources(executable)).toBe(false);
});

it('never removes a link or its target', async () => {
  const target = join(directory, 'target');
  await mkdir(target);
  await writeFile(join(target, backupMarker), '');
  await writeFile(join(target, 'keep.txt'), 'keep');
  await symlink(target, oldResourcesPath(executable), 'junction');
  expect(await removeOldResources(executable)).toBe(false);
  expect(await readFile(join(target, 'keep.txt'), 'utf8')).toBe('keep');
  await rm(oldResourcesPath(executable));
});
