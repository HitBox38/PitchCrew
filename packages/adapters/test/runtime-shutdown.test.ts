import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { runAcpText } from '../src/acp.ts';
import { runCliText } from '../src/process.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}));

const fakeProcess = () =>
  Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
  });

afterEach(async () => {
  vi.useRealTimers();
  vi.resetAllMocks();
  await cleanup();
});

it.each(['cli', 'acp'] as const)(
  '%s reports the 30-minute failure even if the runtime never closes its streams',
  async (transport) => {
    const context = await contextFor('kiro-cli');
    const child = fakeProcess();
    vi.mocked(spawn).mockImplementation(() => child as unknown as ReturnType<typeof spawn>);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const run =
      transport === 'cli'
        ? runCliText(process.execPath, [], context, 'Fixture', () => null)
        : runAcpText(process.execPath, [], context, 'Fixture');
    let failure: unknown;
    void run.catch((error) => {
      failure = error;
    });
    await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
    expect(child.kill).not.toHaveBeenCalled();
    expect(failure).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(child.kill).toHaveBeenCalledOnce();
    // No close event follows termination, as when a descendant still owns a pipe.
    await vi.advanceTimersByTimeAsync(2000);
    expect(failure).toMatchObject({
      message: 'Pitchcrew stopped the runtime after its 30-minute limit.',
      code: 'ETIMEDOUT',
    });
    expect([child.stdin, child.stdout, child.stderr].every((stream) => stream.destroyed)).toBe(
      true,
    );
  },
);

it('preserves a finished CLI result when a descendant holds a pipe through the deadline', async () => {
  const context = await contextFor('kiro-cli');
  const child = fakeProcess();
  vi.mocked(spawn).mockImplementation(() => child as unknown as ReturnType<typeof spawn>);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const run = runCliText(process.execPath, [], context, 'Fixture', (event) => String(event.result));
  await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
  child.stdout.write(JSON.stringify({ result: 'finished' }));
  Object.assign(child, { exitCode: 0 });
  child.emit('exit', 0, null);
  await vi.advanceTimersByTimeAsync(2000);
  await expect(run).resolves.toBe('finished');
  expect(child.kill).not.toHaveBeenCalled();
  expect(child.stdout.destroyed).toBe(true);
});

it.each(['cli', 'acp'] as const)(
  '%s keeps user cancellation when its process does not close',
  async (transport) => {
    const controller = new AbortController();
    const context = { ...(await contextFor('kiro-cli')), signal: controller.signal };
    const child = fakeProcess();
    vi.mocked(spawn).mockImplementation(() => child as unknown as ReturnType<typeof spawn>);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const run =
      transport === 'cli'
        ? runCliText(process.execPath, [], context, 'Fixture', () => null)
        : runAcpText(process.execPath, [], context, 'Fixture');
    const rejected = expect(run).rejects.toThrow('Run cancelled.');
    controller.abort();
    await vi.advanceTimersByTimeAsync(2000);
    await rejected;
    expect(child.stdout.destroyed).toBe(true);
  },
);
