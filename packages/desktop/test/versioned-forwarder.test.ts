import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { forwarderSource, shellCode } from '../../../scripts/versioned-layout.ts';

let resources: string;
const versions = () => join(resources, 'versions');
const install = async (version: string) => {
  const dist = join(versions(), version, 'runtime', 'dist');
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, 'cli.js'), `console.log(${JSON.stringify(version)});\n`);
};
const state = (value: unknown) =>
  writeFile(
    join(versions(), 'state.json'),
    typeof value === 'string' ? value : JSON.stringify(value),
  );
/** Runs the stable forwarder as the login task would and returns the version it started. */
const run = () =>
  execFileSync(process.execPath, [join(resources, 'runtime/packages/orchestrator/src/cli.mjs')], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();

beforeEach(async () => {
  resources = await mkdtemp(join(tmpdir(), 'pitchcrew-forwarder-'));
  const forwarder = join(resources, 'runtime/packages/orchestrator/src');
  await mkdir(forwarder, { recursive: true });
  // The same source, as plain JavaScript Node can run without a loader.
  await writeFile(join(forwarder, 'cli.mjs'), forwarderSource('1.0.0'));
  await install('1.0.0');
  await install('1.1.0');
});
afterEach(() => rm(resources, { recursive: true, force: true }));

it('starts the baked version without a state, the current version, and a trial first', async () => {
  expect(run()).toBe('1.0.0');
  await state({ current: '1.1.0' });
  expect(run()).toBe('1.1.0');
  await state({
    current: '1.0.0',
    trial: { version: '1.1.0', commit: 'a'.repeat(40), attempt: 0 },
  });
  expect(run()).toBe('1.1.0');
});

it('falls back from a trial whose payload is missing to the current version', async () => {
  await install('1.2.0');
  await state({
    current: '1.1.0',
    trial: { version: '1.3.0', commit: 'a'.repeat(40), attempt: 0 },
  });
  expect(run()).toBe('1.1.0');
});

it('treats a damaged state or a missing payload as absent', async () => {
  await state('{"current":');
  expect(run()).toBe('1.0.0');
  await state({ current: '../../outside' });
  expect(run()).toBe('1.0.0');
  await state({ current: '1.2.0' });
  expect(run()).toBe('1.0.0');
});

it('falls back to the newest installed version when the baked one was removed', async () => {
  await rm(join(versions(), '1.0.0'), { recursive: true });
  await install('1.10.0');
  await state('damaged');
  expect(run()).toBe('1.10.0');
});

it('hashes what the installer freezes into the shell code, whatever the line endings', async () => {
  const desktop = join(resources, 'desktop');
  await mkdir(join(desktop, 'dist'), { recursive: true });
  await mkdir(join(desktop, 'installer'), { recursive: true });
  const bootstrap = join(desktop, 'dist', 'bootstrap.mjs');
  const installer = join(desktop, 'installer', 'installer.nsh');
  const bunfig = join(resources, 'bunfig.toml');
  const builderConfig = join(resources, 'electron-builder.config.ts');
  const code = async (files: Record<string, string>, electronBuilder = '26.15.3') => {
    for (const [file, text] of Object.entries({
      [bootstrap]: 'boot\n',
      [installer]: 'a\nb\n',
      [bunfig]: 'x = 1\n',
      [builderConfig]: 'nsis: { oneClick: false }\n',
      ...files,
    }))
      await writeFile(file, text);
    return shellCode({ desktop, bunfig, builderConfig, electronBuilder });
  };
  const shell = await code({});
  expect(shell).toMatch(/^[0-9a-f]{64}$/);
  expect(await code({ [installer]: 'a\r\nb\r\n' })).toBe(shell);
  for (const changed of [
    { [bootstrap]: 'boot2\n' },
    { [installer]: 'a\nc\n' },
    { [bunfig]: 'x = 2\n' },
    { [builderConfig]: 'nsis: { oneClick: true }\n' },
  ])
    expect(await code(changed)).not.toBe(shell);
  expect(await code({}, '26.16.0')).not.toBe(shell);
});
