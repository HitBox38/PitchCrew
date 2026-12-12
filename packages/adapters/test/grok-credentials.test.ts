import { afterEach, expect, test, vi } from 'vitest';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { withRuntimeConnection } from '../src/process/runtime-connection.ts';
import {
  GrokSignInInUseError,
  holdGrokCredentialWrite,
  withWorkspaceGrokCredentials,
  workspaceGrokCredentialState,
} from '../src/process/auth-credentials.ts';
import { startNativeRuntimeSignIn, startNativeRuntimeSignOut } from '../src/runtime-auth/index.ts';
import { checkRuntimeAuthentication } from '../src/maintenance/authentication.ts';
import { grok } from '../src/grok/index.ts';
import { runCliText } from '../src/process.ts';
import { contextFor, cleanup } from './helpers/runtime.ts';
import { runtimeTimeLimit } from '@pitchcrew/core/run-limits';

const roots: string[] = [];
const credentials = (key: string) =>
  JSON.stringify({ 'https://accounts.x.ai/sign-in': { auth_mode: 'session_token', key } });
const fixture = async (signedIn = true) => {
  const root = await mkdtemp(join(tmpdir(), 'pitchcrew-grok-credentials-'));
  roots.push(root);
  const base = join(root, 'runtime-auth', 'grok'),
    fallback = join(root, 'runs', 'fixture-job', 'grok-home');
  await mkdir(base, { recursive: true, mode: 0o700 });
  if (signedIn)
    await writeFile(join(base, 'auth.json'), credentials('fictional-original-token'), {
      mode: 0o600,
    });
  const scoped = <T>(action: () => T) => withRuntimeConnection('grok', {}, action, base);
  return { root, base, fallback, scoped };
};
const deferred = () => {
  let resolvePromise!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
};
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
  for (const root of roots.splice(0)) {
    if (
      dirname(resolve(root)) !== resolve(tmpdir()) ||
      !basename(root).startsWith('pitchcrew-grok-credentials-')
    )
      throw new Error('Unsafe Grok fixture cleanup path.');
    await rm(root, { recursive: true, force: true });
  }
});

test('runs OAuth operations in a private home beside the workspace sign-in without copying it', async () => {
  const { base, fallback, scoped } = await fixture();
  await writeFile(join(base, 'config.toml'), 'foreign-config = true');
  await mkdir(join(base, 'plugins'));
  await writeFile(join(base, 'plugins', 'foreign-plugin.js'), 'foreign');
  let operationHome = '';
  const result = await scoped(() =>
    withWorkspaceGrokCredentials(fallback, undefined, async (home, authPath) => {
      operationHome = home!;
      expect(dirname(home!)).toBe(await realpath(base));
      expect(home).not.toContain(join('runs', 'fixture-job'));
      expect(await readdir(home!)).toEqual([]);
      expect(authPath).toBe(join(await realpath(base), 'auth.json'));
      await writeFile(join(home!, 'config.toml'), 'generated-scoped-config = true', {
        mode: 0o600,
      });
      // Grok rotates the token in place through GROK_AUTH_PATH; Pitchcrew writes nothing back.
      await writeFile(authPath!, credentials('fictional-rotated-token'), { mode: 0o600 });
      return 'fictional completed run';
    }),
  );
  expect(result).toBe('fictional completed run');
  expect(await readFile(join(base, 'auth.json'), 'utf8')).toBe(
    credentials('fictional-rotated-token'),
  );
  expect(await readFile(join(base, 'config.toml'), 'utf8')).toBe('foreign-config = true');
  await expect(stat(operationHome)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(fallback)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('runs OAuth operations in parallel instead of taking turns on the sign-in', async () => {
  const { fallback, scoped } = await fixture();
  const enteredA = deferred(),
    enteredB = deferred(),
    release = deferred();
  const operation = (entered: ReturnType<typeof deferred>) =>
    scoped(() =>
      withWorkspaceGrokCredentials(fallback, undefined, async (home) => {
        entered.resolve();
        await release.promise;
        return home;
      }),
    );
  const first = operation(enteredA),
    second = operation(enteredB);
  await Promise.all([enteredA.promise, enteredB.promise]);
  release.resolve();
  const [homeA, homeB] = await Promise.all([first, second]);
  expect(homeA).not.toBe(homeB);
});

test('refuses sign-in and sign-out while runs use the sign-in and names how many', async () => {
  const { base, fallback, scoped } = await fixture();
  const entered = [deferred(), deferred()],
    release = deferred();
  const runs = entered.map((started) =>
    scoped(() =>
      withWorkspaceGrokCredentials(fallback, undefined, async () => {
        started.resolve();
        await release.promise;
      }),
    ),
  );
  await Promise.all(entered.map((started) => started.promise));
  const options = {
    command: process.execPath,
    signal: new AbortController().signal,
    onAction: () => {},
  };
  await scoped(async () => {
    expect(() => startNativeRuntimeSignOut('grok', options)).toThrow(
      '2 Grok runs are using this sign-in. Wait for them to finish or stop them, then try again.',
    );
    expect(() => startNativeRuntimeSignIn('grok', options)).toThrow(GrokSignInInUseError);
    expect(() =>
      startNativeRuntimeSignIn('grok', { ...options, methodId: 'acp:grok.com' }),
    ).toThrow(GrokSignInInUseError);
  });
  expect(await readFile(join(base, 'auth.json'), 'utf8')).toBe(
    credentials('fictional-original-token'),
  );
  release.resolve();
  await Promise.all(runs);
  holdGrokCredentialWrite(base)();
});

test('a run waits with a reported phase while a sign-in change is open and can be cancelled', async () => {
  const { base, fallback, scoped } = await fixture();
  const releaseSignIn = holdGrokCredentialWrite(base);
  const action = vi.fn(async () => 'started');
  const onWait = vi.fn();
  const controller = new AbortController();
  const cancelled = scoped(() =>
    withWorkspaceGrokCredentials(fallback, controller.signal, action, onWait),
  );
  const waiting = scoped(() => withWorkspaceGrokCredentials(fallback, undefined, action, onWait));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(onWait).toHaveBeenCalledTimes(2);
  expect(action).not.toHaveBeenCalled();
  controller.abort();
  await expect(cancelled).rejects.toThrow('Run cancelled');
  releaseSignIn();
  expect(await waiting).toBe('started');
  expect(action).toHaveBeenCalledTimes(1);
});

test('refuses a sign-in change during a model read without counting it as a run', async () => {
  const { base, scoped } = await fixture();
  const entered = deferred(),
    release = deferred();
  const read = scoped(() =>
    withWorkspaceGrokCredentials(undefined, undefined, async (home, authPath) => {
      expect(await readdir(home!)).toEqual([]);
      expect(authPath).toBe(join(await realpath(base), 'auth.json'));
      entered.resolve();
      await release.promise;
    }),
  );
  await entered.promise;
  expect(() => holdGrokCredentialWrite(base)).toThrow('reading its model list');
  release.resolve();
  await read;
});

test('keeps API-key-only runs parallel and does not create credential copies', async () => {
  const { fallback, scoped, base } = await fixture(false);
  const enteredA = deferred(),
    enteredB = deferred(),
    release = deferred();
  const operation = (home: string, entered: ReturnType<typeof deferred>) =>
    scoped(() =>
      withWorkspaceGrokCredentials(home, undefined, async (actual) => {
        expect(actual).toBe(home);
        entered.resolve();
        await release.promise;
      }),
    );
  const first = operation(fallback, enteredA),
    second = operation(`${fallback}-second`, enteredB);
  await Promise.all([enteredA.promise, enteredB.promise]);
  expect(await readdir(base)).toEqual([]);
  release.resolve();
  await Promise.all([first, second]);
});

test('removes the operation home when an owned process is cancelled', async () => {
  const { fallback, scoped } = await fixture();
  let operationHome = '';
  await expect(
    scoped(() =>
      withWorkspaceGrokCredentials(fallback, undefined, async (home) => {
        operationHome = home!;
        throw new Error('Run cancelled.');
      }),
    ),
  ).rejects.toThrow('Run cancelled');
  await expect(stat(operationHome)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(
    scoped(() => withWorkspaceGrokCredentials(fallback, undefined, async () => 'next')),
  ).resolves.toBe('next');
});

test('preserves the primary run failure when the sign-in becomes unreadable and redacts native credentials', async () => {
  const { base, fallback, scoped } = await fixture();
  await expect(
    scoped(() =>
      withWorkspaceGrokCredentials(fallback, undefined, async () => {
        await writeFile(join(base, 'auth.json'), 'fictional malformed storage');
        throw Object.assign(new Error('Run failed using fictional-original-token'), {
          code: 'FIXTURE_RUN_FAILURE',
        });
      }),
    ),
  ).rejects.toMatchObject({ message: 'Run failed using [redacted]', code: 'FIXTURE_RUN_FAILURE' });
  expect((await readdir(base)).filter((name) => name.startsWith('.run-'))).toEqual([]);
});

test('redacts tokens rotated by the native process before reporting a failed run', async () => {
  const { base, fallback, scoped } = await fixture();
  await expect(
    scoped(() =>
      withWorkspaceGrokCredentials(fallback, undefined, async (_home, authPath) => {
        await writeFile(authPath!, credentials('fictional-new-token'));
        throw new Error('Native error fictional-new-token with old fictional-original-token');
      }),
    ),
  ).rejects.toThrow('Native error [redacted] with old [redacted]');
  expect(await readFile(join(base, 'auth.json'), 'utf8')).toBe(credentials('fictional-new-token'));
});

test.each(['malformed', 'oversized', 'redirected', 'hardlinked'] as const)(
  'rejects %s private authentication files without importing ambient credentials',
  async (kind) => {
    const { root, base, fallback, scoped } = await fixture(false);
    vi.stubEnv('GROK_HOME', root);
    await writeFile(join(root, 'auth.json'), credentials('fictional-ambient-token'));
    if (kind === 'malformed') await writeFile(join(base, 'auth.json'), '{fictional broken JSON');
    else if (kind === 'oversized')
      await writeFile(join(base, 'auth.json'), 'x'.repeat(64 * 1024 + 1));
    else if (kind === 'hardlinked') await link(join(root, 'auth.json'), join(base, 'auth.json'));
    else {
      await rm(base, { recursive: true });
      const redirected = join(root, 'redirected');
      await mkdir(redirected);
      await symlink(redirected, base, process.platform === 'win32' ? 'junction' : 'dir');
    }
    expect(await scoped(() => workspaceGrokCredentialState())).toBe('invalid');
    const launch = vi.fn(async () => {});
    await expect(
      scoped(() => withWorkspaceGrokCredentials(fallback, undefined, launch)),
    ).rejects.toThrow('workspace Grok sign-in');
    expect(launch).not.toHaveBeenCalled();
    expect(await readFile(join(root, 'auth.json'), 'utf8')).toBe(
      credentials('fictional-ambient-token'),
    );
  },
);

test('reports private native credential presence as unverified rather than missing an API key', async () => {
  const { scoped, base } = await fixture();
  vi.stubEnv('XAI_API_KEY', '');
  const result = await scoped(() => checkRuntimeAuthentication({ runtime: 'grok', model: '' }));
  expect(result.status).toBe('unknown');
  expect(result.detail).toContain('native Grok credentials are present');
  expect(JSON.stringify(result)).not.toContain('fictional-original-token');
  await rm(join(base, 'auth.json'));
  expect(
    (await scoped(() => checkRuntimeAuthentication({ runtime: 'grok', model: '' }))).status,
  ).toBe('missing');
});

test('uses an empty disposable model-discovery home when no workspace credential scope exists', async () => {
  const { root } = await fixture();
  vi.stubEnv('GROK_HOME', root);
  await writeFile(join(root, 'auth.json'), credentials('fictional-global-token'));
  let temporary = '';
  await withWorkspaceGrokCredentials(undefined, undefined, async (home) => {
    temporary = home!;
    expect(home).not.toBe(root);
    expect(await readdir(home!)).toEqual([]);
  });
  await expect(stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(root, 'auth.json'), 'utf8')).toBe(
    credentials('fictional-global-token'),
  );
});

test('keeps the Grok tool and configuration boundary while using a private OAuth run home', async () => {
  const { scoped, base } = await fixture();
  const context = await contextFor('grok');
  let operationHome = '';
  vi.mocked(runCliText).mockImplementationOnce(
    async (_command, args, actualContext, _prompt, _extract, environment) => {
      operationHome = environment!.GROK_HOME!;
      expect(dirname(operationHome)).toBe(await realpath(base));
      expect(operationHome.startsWith(context.directory)).toBe(false);
      expect(actualContext.mcp).toEqual(context.mcp);
      expect(args[args.indexOf('--tools') + 1]).toBe('GrokBuild:search_tool,GrokBuild:use_tool');
      expect(args[args.indexOf('--allow') + 1]).toBe('MCPTool(pitchcrew__*)');
      expect(args[args.indexOf('--deny') + 1]).toBe('Read(**)');
      expect(environment!.GROK_AUTH).toBeUndefined();
      expect(environment!.GROK_AUTH_PATH).toBe(join(await realpath(base), 'auth.json'));
      expect(args).toContain('--verbatim');
      expect(await readdir(operationHome)).not.toContain('auth.json');
      const config = await readFile(join(operationHome, 'config.toml'), 'utf8');
      expect(config).toContain('imported = true');
      expect(config).toContain('load_envrc = false');
      const mcp = config.split('[mcp_servers.pitchcrew]')[1];
      expect(mcp).toContain('env."GROK_AUTH_PATH" = ""');
      for (const key of ['PITCHCREW_RUN_TOKEN', 'PITCHCREW_DAEMON_URL'])
        expect(mcp).toContain(`env."${key}" = ${JSON.stringify(context.mcp.env[key])}`);
      return JSON.stringify({ role: 'scout', fit: 87, reasons: ['Fixture result'] });
    },
  );
  expect(await scoped(() => grok.run(context))).toMatchObject({ role: 'scout', fit: 87 });
  await expect(stat(operationHome)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readdir(context.directory)).not.toContain('auth.json');
});

test('an expired caller deadline starts no run', async () => {
  const { scoped } = await fixture();
  const context = await contextFor('grok');
  context.deadline = { expiresAt: Date.now() - 1 };
  vi.mocked(runCliText).mockClear();
  await expect(scoped(() => grok.run(context))).rejects.toMatchObject({ code: 'ETIMEDOUT' });
  expect(runCliText).not.toHaveBeenCalled();
});

const fitResult = JSON.stringify({ role: 'scout', fit: 87, reasons: ['Fixture result'] });

test('keeps API-key runs on their run home with --verbatim and ignores an ambient auth path', async () => {
  const { scoped } = await fixture(false);
  vi.stubEnv('GROK_AUTH_PATH', join(tmpdir(), 'fictional-ambient-auth.json'));
  const context = await contextFor('grok');
  vi.mocked(runCliText).mockImplementationOnce(async (_command, args, _context, _p, _e, env) => {
    expect(env!.GROK_HOME).toBe(join(context.directory, 'grok-home'));
    expect(env).toHaveProperty('GROK_AUTH_PATH', undefined);
    expect(args).toContain('--verbatim');
    return fitResult;
  });
  expect(await scoped(() => grok.run(context))).toMatchObject({ fit: 87 });
});

test('starts two OAuth runs at the same time', async () => {
  const { scoped } = await fixture();
  const started = [deferred(), deferred()],
    finish = deferred();
  let calls = 0;
  vi.mocked(runCliText).mockImplementation(async () => {
    started[calls++]!.resolve();
    await finish.promise;
    return fitResult;
  });
  const runs = [await contextFor('grok'), await contextFor('grok')].map((context) =>
    scoped(() => grok.run(context)),
  );
  await Promise.all(started.map((entry) => entry.promise));
  finish.resolve();
  await Promise.all(runs);
  vi.mocked(runCliText).mockReset();
});

test('starts the ordinary limit with the prompt and keeps it for the retry', async () => {
  const { scoped } = await fixture();
  const context = await contextFor('grok');
  expect(context.deadline).toBeUndefined();
  const deadlines: unknown[] = [];
  const before = Date.now();
  vi.mocked(runCliText)
    .mockImplementationOnce(async (_command, _args, actual) => {
      deadlines.push(actual.deadline);
      return 'not JSON';
    })
    .mockImplementationOnce(async (_command, _args, actual) => {
      deadlines.push(actual.deadline);
      return fitResult;
    });
  expect(await scoped(() => grok.run(context))).toMatchObject({ fit: 87 });
  expect(deadlines).toHaveLength(2);
  expect(deadlines[0]).toBe(context.deadline);
  expect(deadlines[1]).toBe(context.deadline);
  expect(context.deadline!.expiresAt).toBeGreaterThanOrEqual(before + runtimeTimeLimit);
});

test('waits for an open sign-in change with a phase, then starts the limit at the prompt', async () => {
  const { base, scoped } = await fixture();
  const context = await contextFor('grok');
  const phases: string[] = [];
  context.onPhase = (phase) => phases.push(phase);
  vi.mocked(runCliText).mockClear();
  vi.mocked(runCliText).mockImplementationOnce(async () => fitResult);
  const releaseSignIn = holdGrokCredentialWrite(base);
  const run = scoped(() => grok.run(context));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(phases).toEqual(['Waiting for the Grok sign-in to finish…']);
  expect(runCliText).not.toHaveBeenCalled();
  expect(context.deadline).toBeUndefined();
  const released = Date.now();
  releaseSignIn();
  expect(await run).toMatchObject({ fit: 87 });
  expect(context.deadline!.expiresAt).toBeGreaterThanOrEqual(released + runtimeTimeLimit);
});

test('a caller deadline also caps the wait for a sign-in change', async () => {
  const { base, scoped } = await fixture();
  const context = await contextFor('grok');
  context.deadline = { expiresAt: Date.now() + 50 };
  vi.mocked(runCliText).mockClear();
  const releaseSignIn = holdGrokCredentialWrite(base);
  try {
    await expect(scoped(() => grok.run(context))).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    expect(runCliText).not.toHaveBeenCalled();
  } finally {
    releaseSignIn();
  }
});

vi.mock('../src/process.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/process.ts')>();
  return { ...original, runCliText: vi.fn() };
});
