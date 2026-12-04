import { adapters } from '@pitchcrew/adapters';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import metadata from '../../../package.json' with { type: 'json' };
import type { CrewContext } from '../src/crew/types.ts';
import { acquireDaemonLock } from '../src/background/lock.ts';
import { runDaemon, type DaemonProcess } from '../src/daemon.ts';
import * as server from '../src/server.ts';
import { isolateRuntimes, reservePort, restoreRuntimes } from './helpers/daemon.ts';

type Daemon = Awaited<ReturnType<typeof server.createDaemon>>;
const daemons: Daemon[] = [];
const folders: string[] = [];

beforeEach(() => {
  isolateRuntimes();
  vi.stubEnv('PITCHCREW_SEED_SKILLS', '0');
  vi.stubEnv('PITCHCREW_UPDATE_CHECKS', '0');
  vi.stubEnv('PITCHCREW_POSTHOG_DISABLED', '1');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.allSettled(daemons.splice(0).map((daemon) => daemon.close()));
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  restoreRuntimes();
  for (const folder of folders.splice(0)) {
    if (dirname(folder) !== resolve(tmpdir()) || !basename(folder).startsWith('pitchcrew-boot-'))
      throw new Error('Unsafe fixture cleanup path.');
    await rm(folder, { recursive: true, force: true });
  }
});

const workspace = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-boot-'));
  folders.push(directory);
  const reservation = await reservePort();
  reservation.release();
  return {
    directory,
    port: reservation.port,
    argv: ['--home', directory, '--port', String(reservation.port)],
  };
};

/** Records exits and stop requests instead of ending the test runner. */
const fakeProcess = () => {
  let stop: (finishUpdates: boolean) => void = () => {};
  let exit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (exit = resolve));
  const host: DaemonProcess = {
    exit: (code) => exit(code),
    onStop: (listener) => (stop = listener),
  };
  return { host, exited, stop: () => stop(false) };
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const get = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
    (done, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          agent: false,
          headers: { host: `127.0.0.1:${port}`, ...headers },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (body += chunk));
          res.on('end', () => done({ status: res.statusCode!, headers: res.headers, body }));
        },
      );
      req.on('error', reject);
      req.end();
    },
  );
const health = async (port: number) => JSON.parse((await get(port, '/api/health')).body);
const refused = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      done(false);
    });
    socket.once('error', () => done(true));
  });
const lockReleased = (directory: string) =>
  access(join(directory, 'daemon.lock')).then(
    () => false,
    () => true,
  );
const foreignRequests = (port: number) =>
  Promise.all([
    get(port, '/api/health', { host: `localhost:${port}` }),
    get(port, '/api/health', { origin: 'https://example.invalid' }),
    get(port, '/api/health', { 'sec-fetch-site': 'cross-site' }),
  ]);

describe('command-line daemon boot', () => {
  it('answers health with its boot phase and progress until Fastify adopts the listener', async () => {
    const { directory, port, argv } = await workspace();
    const first = deferred();
    const second = deferred();
    const started = runDaemon(argv, fakeProcess().host, async () => ({
      createDaemon: async (options) => {
        options.boot!.phase('migration', { detail: 'Fixture step', progress: 0.25 });
        await first.promise;
        options.boot!.phase('migration', { detail: 'Fixture step', progress: 0.75 });
        await second.promise;
        return server.createDaemon(options);
      },
    }));
    await expect
      .poll(() => health(port).catch(() => null))
      .toEqual({
        app: 'pitchcrew',
        version: metadata.version,
        service: false,
        // A caller that started the daemon can tell it from another one on the same port.
        pid: process.pid,
        ready: false,
        phase: { id: 'migration', detail: 'Fixture step', progress: 0.25 },
      });
    const api = await get(port, '/api/snapshot');
    expect(api.status).toBe(503);
    expect(api.headers['retry-after']).toBe('1');
    expect(api.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(api.body)).toEqual({ error: 'Pitchcrew is starting.' });
    const page = await get(port, '/');
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toContain('<meta http-equiv="refresh" content="1">');
    expect(page.body).not.toContain(directory);
    for (const response of await foreignRequests(port)) {
      expect(response.status).toBe(403);
      expect(response.body).not.toContain('phase');
    }
    first.resolve();
    await expect.poll(async () => (await health(port)).phase).toMatchObject({ progress: 0.75 });
    second.resolve();
    const daemon = (await started)!;
    daemons.push(daemon);
    expect(await health(port)).toEqual({
      app: 'pitchcrew',
      version: metadata.version,
      service: false,
      pid: process.pid,
      ready: true,
    });
    for (const response of await foreignRequests(port)) expect(response.status).toBe(403);
    // Only a session this daemon issued reads its process ID, which ties the session to it.
    expect((await get(port, '/api/session')).status).toBe(403);
    const cookie = String((await get(port, '/')).headers['set-cookie']).split(';')[0];
    const session = await get(port, '/api/session', { cookie, 'x-pitchcrew-client': 'ui' });
    expect(JSON.parse(session.body)).toEqual({ pid: process.pid });
    // afterReady() starts the scheduler once the first runtime check has settled.
    const context = (daemon.service as unknown as { context: CrewContext }).context;
    await expect.poll(() => context.schedulerTimer).toBeDefined();
  });

  it('refuses a second daemon on the same folder before it listens, and two competing starts leave one', async () => {
    const { directory, port, argv } = await workspace();
    const other = await reservePort();
    other.release();
    const results = await Promise.allSettled([
      runDaemon(argv, fakeProcess().host),
      runDaemon(argv, fakeProcess().host),
    ]);
    const winners = results.filter((result) => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    daemons.push((winners[0] as PromiseFulfilledResult<Daemon | undefined>).value!);
    expect(results.find((result) => result.status === 'rejected')).toBeDefined();
    expect(await health(port)).toMatchObject({ ready: true });
    await expect(
      runDaemon(['--home', directory, '--port', String(other.port)], fakeProcess().host),
    ).rejects.toThrow('already running for this data folder');
    expect(await refused(other.port)).toBe(true);
  });

  it.each([
    ['an import failure', 'import'],
    ['an initialization failure', 'initialize'],
    ['a port in use', 'port'],
    ['a stop request', 'signal'],
  ] as const)(
    'closes the listener, releases the lock and exits after %s during boot',
    async (_, failure) => {
      const { directory, port, argv } = await workspace();
      const process = fakeProcess();
      const holder = failure === 'port' ? createServer() : undefined;
      if (holder) {
        holder.listen(port, '127.0.0.1');
        await once(holder, 'listening');
      }
      const gate = deferred();
      if (failure === 'initialize')
        vi.spyOn(adapters.codex, 'detect').mockRejectedValue(new Error('Fixture runtime failure.'));
      const load =
        failure === 'import'
          ? () => Promise.reject(new Error('Fixture import failure.'))
          : failure === 'signal'
            ? async () => {
                await gate.promise;
                return server;
              }
            : () => import('../src/server.ts');
      try {
        const started = runDaemon(argv, process.host, load);
        if (failure === 'signal') {
          await expect.poll(() => health(port).catch(() => null)).toMatchObject({ ready: false });
          process.stop();
        }
        expect(await process.exited).toBe(failure === 'signal' ? 0 : 1);
        gate.resolve();
        await started;
        if (!holder) expect(await refused(port)).toBe(true);
        expect(await lockReleased(directory)).toBe(true);
      } finally {
        holder?.close();
      }
    },
  );

  it('serves the app before checking runtimes when roles exist but no health was saved', async () => {
    const { directory, argv } = await workspace();
    const first = fakeProcess();
    await runDaemon(argv, first.host);
    first.stop();
    await first.exited;
    // An upgrade from a version that did not save runtime health.
    await rm(join(directory, 'runtime-maintenance.json'), { force: true });
    const order: string[] = [];
    vi.spyOn(adapters.codex, 'detect').mockImplementation(async () => {
      order.push('detect');
      return { id: 'codex', available: false, version: '', detail: 'Fixture.' };
    });
    const daemon = (await runDaemon(argv, fakeProcess().host, async () => ({
      createDaemon: (options) => {
        const serve = options.boot!.serve;
        options.boot!.serve = (handler) => {
          order.push('serve');
          serve(handler);
        };
        return server.createDaemon(options);
      },
    })))!;
    daemons.push(daemon);
    await expect.poll(() => order).toContain('detect');
    expect(order[0]).toBe('serve');
  });

  it('keeps the lock until a stopped initialization has finished and cleaned up', async () => {
    const { directory, port, argv } = await workspace();
    const process = fakeProcess();
    const gate = deferred();
    const entered = deferred();
    // The first run checks runtimes while it opens the board; hold it there.
    vi.spyOn(adapters.codex, 'detect').mockImplementation(async () => {
      entered.resolve();
      await gate.promise;
      return { id: 'codex', available: false, version: '', detail: 'Fixture.' };
    });
    const started = runDaemon(argv, process.host);
    await entered.promise;
    process.stop();
    let exited = false;
    void process.exited.then(() => (exited = true));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(exited).toBe(false);
    expect(await lockReleased(directory)).toBe(false);
    gate.resolve();
    expect(await process.exited).toBe(0);
    expect(await started).toBeUndefined();
    expect(await lockReleased(directory)).toBe(true);
    expect(await refused(port)).toBe(true);
  });

  it('exits after a bounded wait for an initialization that never settles, leaving its lock', async () => {
    const { directory, port, argv } = await workspace();
    const process = fakeProcess();
    process.host.stopWait = 300;
    void runDaemon(argv, process.host, async () => ({
      createDaemon: () => new Promise<never>(() => {}),
    }));
    await expect.poll(() => health(port).catch(() => null)).toMatchObject({ ready: false });
    process.stop();
    expect(await process.exited).toBe(0);
    // The stuck initialization may still own the board, so the lock stays until this process
    // ends; a replacement then claims the lock of the exited owner and opens the workspace.
    expect(await lockReleased(directory)).toBe(false);
    expect(await refused(port)).toBe(true);
    const replacement = await acquireDaemonLock(
      directory,
      { port, service: false },
      { isAlive: () => false, answers: async () => false, now: Date.now, bootTime: () => 0 },
    );
    await replacement.release();
    const next = (await runDaemon(argv, fakeProcess().host))!;
    daemons.push(next);
    expect(await health(port)).toMatchObject({ ready: true });
  });

  it('frees its port after a clean shutdown with an HTTP connection still open', async () => {
    const { port, argv } = await workspace();
    const process = fakeProcess();
    const daemon = (await runDaemon(argv, process.host))!;
    const socket = connect(port, '127.0.0.1');
    await once(socket, 'connect');
    process.stop();
    expect(await process.exited).toBe(0);
    expect(daemon.http.listening).toBe(false);
    const next = createServer();
    next.listen(port, '127.0.0.1');
    await once(next, 'listening');
    next.close();
    socket.destroy();
  });
});
