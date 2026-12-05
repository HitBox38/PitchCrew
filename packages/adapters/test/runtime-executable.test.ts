import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  runtimeCommand,
  runtimeExecutable,
  withRuntimeExecutables,
} from '../src/process/executable.ts';
import { detectCli } from '../src/process/health.ts';
import { findRuntimeExecutable } from '../src/maintenance/installation.ts';

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) {
    if (
      dirname(resolve(folder)) !== resolve(tmpdir()) ||
      !basename(folder).startsWith('pitchcrew-executable-')
    )
      throw new Error('Unsafe fixture cleanup path.');
    await rm(folder, { recursive: true, force: true });
  }
});

it('keeps concurrent workspace choices isolated across asynchronous metadata and launch work', async () => {
  const first = join(tmpdir(), 'fixture-first-codex');
  const second = join(tmpdir(), 'fixture-second-codex');
  await Promise.all(
    [first, second].map((path) =>
      withRuntimeExecutables({ codex: path }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(runtimeExecutable('codex')).toBe(path);
        expect(runtimeCommand('codex', ['--version'])).toEqual({ file: path, args: ['--version'] });
      }),
    ),
  );
  expect(runtimeExecutable('codex')).toBe('codex');
  expect(runtimeExecutable('node')).toBe('node');
});

it('uses the configured executable in both detection and installation resolution', async () => {
  await withRuntimeExecutables({ codex: process.execPath }, async () => {
    expect(await findRuntimeExecutable('codex')).toBe(process.execPath);
    const health = await detectCli('codex', 'codex');
    expect(health.available).toBe(true);
    expect(health.version).toMatch(/^v\d+\./);
  });
});

it('does not silently use PATH when a configured executable disappears', async () => {
  await withRuntimeExecutables({ codex: join(tmpdir(), 'fixture-not-present-codex') }, async () => {
    expect(await findRuntimeExecutable('codex')).toBeNull();
    expect((await detectCli('codex', 'codex')).available).toBe(false);
  });
});

it('ends a version check that ignores termination at its deadline and kills the process', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pitchcrew-executable-'));
  folders.push(folder);
  const marker = join(folder, 'pid');
  let executable = join(folder, 'pi');
  if (process.platform === 'win32') {
    // Windows has no SIGTERM to ignore; a process that never exits needs the same forced end.
    const script = join(folder, 'node_modules', 'fixture-cli', 'cli.js');
    await mkdir(dirname(script), { recursive: true });
    await writeFile(
      script,
      `require('fs').writeFileSync(${JSON.stringify(marker)}, String(process.pid));\nprocess.on('SIGTERM', () => {});\nsetInterval(() => {}, 1000);\n`,
    );
    executable = join(folder, 'pi.cmd');
    await writeFile(executable, '@ECHO off\r\n"%dp0%\\node_modules\\fixture-cli\\cli.js" %*\r\n');
  } else
    await writeFile(executable, `#!/bin/sh\necho $$ > '${marker}'\ntrap '' TERM\nexec sleep 30\n`, {
      mode: 0o755,
    });
  const started = Date.now();
  const health = await withRuntimeExecutables({ pi: executable }, () => detectCli('pi', 'pi'));
  expect(health).toMatchObject({ available: false, timedOut: true });
  expect(Date.now() - started).toBeLessThan(8000);
  const pid = Number(await readFile(marker, 'utf8'));
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  await expect.poll(alive).toBe(false);
}, 15_000);

it('normalizes npm Windows command shims without invoking a shell and preserves arguments', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pitchcrew-executable-'));
  folders.push(folder);
  const target = join(folder, 'node_modules', 'fixture-cli', 'cli.js');
  await mkdir(join(folder, 'node_modules', 'fixture-cli'), { recursive: true });
  await writeFile(target, 'console.log("fixture");');
  const shim = join(folder, 'codex.cmd');
  await writeFile(shim, '@ECHO off\n"%_prog%" "%dp0%\\node_modules\\fixture-cli\\cli.js" %*\n');
  // Windows separators are meaningful to the real platform resolver; use its native form here.
  await writeFile(
    shim,
    `@ECHO off\n"%_prog%" "%dp0%/${['node_modules', 'fixture-cli', 'cli.js'].join('/')}" %*\n`,
  );
  const invocation = withRuntimeExecutables({ codex: shim }, () =>
    runtimeCommand('codex', ['value; remains one argument']),
  );
  expect(invocation.args).toEqual([target, 'value; remains one argument']);
  expect(invocation.file).not.toMatch(/cmd\.exe|powershell/i);
  await writeFile(shim, '"%_prog%" "%dp0%/../escaped.js" %*');
  expect(() => runtimeCommand(shim, [])).toThrow('outside node_modules');
});
