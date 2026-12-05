import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cliEnvironment } from '../src/process/environment.ts';

afterEach(() => vi.unstubAllEnvs());

it('adds native installation folders to explicit PATH overrides without exposing connector config', () => {
  vi.stubEnv('PITCHCREW_GOOGLE_CLIENT_SECRET', 'fictional-secret');
  const override = join(homedir(), 'custom-bin');
  const environment = cliEnvironment({ PATH: override });
  expect(environment.PATH).toBe(
    [
      override,
      join(homedir(), '.local', 'bin'),
      ...(process.platform === 'win32'
        ? [join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin')]
        : []),
      join(homedir(), '.grok', 'bin'),
      join(homedir(), '.opencode', 'bin'),
    ].join(delimiter),
  );
  expect(environment.PITCHCREW_GOOGLE_CLIENT_SECRET).toBeUndefined();
});
