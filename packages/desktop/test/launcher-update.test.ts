import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, it } from 'vitest';
import { writeInlineBoard } from '../../board/test/fixtures/inline-board.ts';

const findOnPath = (command: string) => {
  const names = process.platform === 'win32' ? [`${command}.exe`, `${command}.cmd`] : [command];
  for (const folder of (process.env.PATH ?? process.env.Path ?? '').split(delimiter))
    for (const name of names)
      if (folder && existsSync(join(folder, name))) return join(folder, name);
  return command;
};
/**
 * The launcher starts a production daemon, which checks every installed provider CLI. A private
 * home and a system-only PATH keep the developer's CLIs and accounts out; the launcher starts the
 * daemon through its own Bun executable, so Bun's folder (which can hold global CLIs) stays off.
 */
const isolatedEnvironment = (home: string) => {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'),
  );
  const system =
    process.platform === 'win32'
      ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')]
      : ['/usr/bin', '/bin'];
  return {
    ...environment,
    HOME: home,
    USERPROFILE: home,
    PATH: system.join(delimiter),
  };
};

it('the actual launcher keeps the migration result on its last startup step, then stops and recovers its daemon over IPC while preserving local files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-launcher-update-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const home = join(directory, 'home');
  await mkdir(home);
  const bun = process.env.PITCHCREW_BUN_EXECUTABLE ?? findOnPath('bun');
  const saved = join(directory, 'saved-work.txt');
  await writeFile(saved, 'Fictional candidate: saved application notes.');
  // A board from before blobs, so startup migrates it and reports the result.
  writeInlineBoard(join(directory, 'pitchcrew.db'));
  const child = spawn(bun, ['--no-env-file', '--no-install', 'scripts/packaged-launcher.ts'], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...isolatedEnvironment(home),
      PITCHCREW_HOME: directory,
      PITCHCREW_PORT: String(port),
      PITCHCREW_SEED_SKILLS: '0',
      PITCHCREW_UPDATE_CHECKS: '0',
      PITCHCREW_POSTHOG_DISABLED: '1',
    },
    windowsHide: true,
  });
  let output = '';
  child.stdout?.on('data', (data) => {
    output += String(data);
  });
  child.stderr?.on('data', (data) => {
    output += String(data);
  });
  // Startup phases arrive before the URL; this test records them and reads the replies after.
  const phases: { id: string; detail?: string }[] = [];
  const nextReply = async (): Promise<unknown> => {
    const [message] = (await once(child, 'message')) as [{ type?: string; id: string }];
    if (message.type !== 'phase') return message;
    phases.push(message);
    return nextReply();
  };
  const receive = () =>
    Promise.race([
      nextReply(),
      once(child, 'exit').then(() => {
        throw new Error(`Launcher exited: ${output}`);
      }),
    ]);
  const health = () =>
    fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) });
  try {
    expect(await receive()).toMatchObject({ url: `http://127.0.0.1:${port}`, canUpdate: true });
    // The startup page shows only the last step's detail, so the final ready carries the result.
    expect(phases.slice(-3)).toMatchObject([
      { id: 'ready', detail: expect.stringMatching(/^Board compacted/) },
      { id: 'verify-update' },
      { id: 'ready', detail: expect.stringMatching(/^Board compacted/) },
    ]);
    expect((await health()).ok).toBe(true);
    let response = receive();
    child.send({ action: 'prepare-update', request: 1, version: '0.2.0' });
    expect(await response).toEqual({ request: 1, ok: true, ownsDaemon: true });
    await expect(health()).rejects.toThrow();
    expect(await readFile(saved, 'utf8')).toContain('saved application notes');
    response = receive();
    child.send({ action: 'recover-update', request: 2 });
    expect(await response).toEqual({ request: 2, ok: true, ownsDaemon: true });
    expect((await health()).ok).toBe(true);
    expect(await readFile(saved, 'utf8')).toContain('saved application notes');
  } finally {
    child.send('stop');
    await once(child, 'exit');
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

it('the actual launcher tells the desktop why it failed before it exits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-launcher-failure-'));
  const home = join(directory, 'home');
  await mkdir(home);
  const bun = process.env.PITCHCREW_BUN_EXECUTABLE ?? findOnPath('bun');
  const child = spawn(bun, ['--no-env-file', '--no-install', 'scripts/packaged-launcher.ts'], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...isolatedEnvironment(home), PITCHCREW_HOME: directory, PITCHCREW_PORT: '1' },
    windowsHide: true,
  });
  // The packaged desktop discards stderr, so the reason must arrive over IPC, before the exit.
  const events: unknown[] = [];
  child.on('message', (message) => events.push(message));
  try {
    // 'close' follows the IPC channel's disconnect, so every message sent has been read by then.
    const [code] = await once(child, 'close');
    expect(code).toBe(1);
    expect(events).toEqual([
      { type: 'failed', message: 'PITCHCREW_PORT must be between 1024 and 65535.' },
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
