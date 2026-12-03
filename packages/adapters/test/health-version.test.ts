import { beforeEach, expect, it, vi } from 'vitest';
import { detectCli } from '../src/process/health.ts';
import { hermesVersion } from '../src/hermes/version.ts';

const fixture = vi.hoisted(() => ({ stdout: '', error: null as object | null }));
vi.mock('node:child_process', () => ({
  // Like execFile, the fixture answers asynchronously.
  execFile: vi.fn((_command, _args, _options, callback) => {
    setImmediate(() => callback(fixture.error, fixture.stdout, ''));
    return {};
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  fixture.error = null;
});

it('normalizes the full provider banner before enforcing the bounded version display', async () => {
  fixture.stdout = `${'Fixture startup notice. '.repeat(12)}\nHermes Agent v0.22.2 (stable)\nPython: 3.14.7`;
  expect(await detectCli('hermes', 'hermes', hermesVersion)).toMatchObject({
    available: true,
    version: '0.22.2',
  });
});

it('retains the existing trimmed 100-character behavior for other CLI callers', async () => {
  fixture.stdout = `  codex-cli 1.2.3\n${'fixture details '.repeat(12)}  `;
  expect(await detectCli('codex', 'codex')).toMatchObject({
    available: true,
    version: fixture.stdout.trim().slice(0, 100),
  });
});

// The deadline itself is covered with a real process in runtime-executable.test.ts.
it.each([
  ['a termination from elsewhere', { killed: false, signal: 'SIGTERM', code: null }],
  ['a maxBuffer overflow', { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }],
  ['a missing command', { code: 'ENOENT' }],
  ['a nonzero exit', { killed: false, signal: null, code: 3 }],
  ['another kill', { killed: true, signal: 'SIGKILL', code: null }],
])('does not report a timeout for %s', async (_, error) => {
  fixture.error = Object.assign(new Error('Fixture failure.'), error);
  const health = await detectCli('codex', 'codex');
  expect(health.available).toBe(false);
  expect(health.timedOut).toBeUndefined();
});
