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
import { acquireBoardLease, BoardLeaseBusyError } from '../src/background/board-lease.ts';
import { writeLegacyBoard } from '../../board/test/fixtures/legacy-board.ts';
import Database from 'better-sqlite3';
import {
  existsSync,
  linkSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { BoardRecoveryError } from '@pitchcrew/board';
import type { DaemonBootPhase } from '@pitchcrew/core/desktop-startup';
import { prepareDaemon } from '../src/background/launcher.ts';
import * as remoteMcp from '../src/remote-mcp/index.ts';
import * as writing from '../src/quality/writing.ts';
import * as lifecycle from '../src/crew/lifecycle.ts';
import * as boardLease from '../src/background/board-lease.ts';
import { writeInlineBoard } from '../../board/test/fixtures/inline-board.ts';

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
    // Long enough for two independent health callers, short enough for the suite.
    failureWait: 2000,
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
      phase: { id: 'ready' },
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
        // A start that fails before Fastify serves keeps answering health with why for a fixed
        // window, even after construction: the listener stays with startup until it serves.
        if (failure === 'import' || failure === 'initialize') {
          const failed = {
            ready: false,
            phase: {
              id: 'failed',
              detail: failure === 'import' ? 'Fixture import failure.' : expect.any(String),
            },
          };
          await expect.poll(() => health(port).catch(() => null)).toMatchObject(failed);
          // A second, independent caller still reads it: the first one did not consume it.
          expect(await health(port)).toMatchObject(failed);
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

describe('board preparation at startup', () => {
  const session = async (port: number) => {
    const cookie = String((await get(port, '/')).headers['set-cookie']).split(';')[0]!;
    return { cookie, 'x-pitchcrew-client': 'ui' };
  };
  const post = (port: number, path: string, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
    }).then((response) => response.json());
  const format = (file: string) => {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      return db.pragma('user_version', { simple: true });
    } finally {
      db.close();
    }
  };

  it('reports migration progress, logs the result and shows the storage notice once', async () => {
    const { directory, port, argv } = await workspace();
    writeLegacyBoard(join(directory, 'pitchcrew.db'));
    const gate = deferred();
    let held = false;
    const started = runDaemon(argv, fakeProcess().host, async () => ({
      createDaemon: (options) =>
        server.createDaemon({
          ...options,
          boardMigration: {
            step: async (name) => {
              if (name !== 'entities' || held) return;
              held = true;
              await gate.promise;
            },
          },
        }),
    }));
    await expect
      .poll(() => health(port).catch(() => null))
      .toMatchObject({ ready: false, phase: { id: 'migration', detail: 'Copying records' } });
    const { progress } = (await health(port)).phase;
    expect(progress).toBeGreaterThan(0.4);
    gate.resolve();
    const daemon = (await started)!;
    daemons.push(daemon);
    expect(daemon.service.board.format).toBe(1);
    expect(
      vi
        .mocked(console.log)
        .mock.calls.some(([line]) => String(line).startsWith('Board compacted:')),
    ).toBe(true);
    const headers = await session(port);
    const notice = JSON.parse((await get(port, '/api/storage-notice', headers)).body);
    expect(notice.notice).toMatchObject({
      backupPath: join(directory, 'pitchcrew.pre-migration.db'),
      message: expect.stringMatching(
        /^Board compacted: \d+ MB → \d+ MB\. The previous file is kept at /,
      ),
    });
    expect(await post(port, '/api/storage-notice/ack', headers)).toEqual({ acknowledged: true });
    expect(JSON.parse((await get(port, '/api/storage-notice', headers)).body)).toEqual({
      notice: null,
    });
  });

  it('a stop during the migration cancels it and leaves the original board alone', async () => {
    const { directory, port, argv } = await workspace();
    const board = join(directory, 'pitchcrew.db');
    writeLegacyBoard(board);
    const process = fakeProcess();
    const gate = deferred();
    const entered = deferred();
    const started = runDaemon(argv, process.host, async () => ({
      createDaemon: (options) =>
        server.createDaemon({
          ...options,
          boardMigration: {
            step: async (name) => {
              if (name !== 'events') return;
              entered.resolve();
              await gate.promise;
            },
          },
        }),
    }));
    await entered.promise;
    process.stop();
    gate.resolve();
    expect(await process.exited).toBe(0);
    expect(await started).toBeUndefined();
    expect(format(board)).toBe(44);
    expect(existsSync(`${board}.migrating`)).toBe(false);
    expect(existsSync(join(directory, 'pitchcrew.pre-migration.db'))).toBe(false);
    expect(await refused(port)).toBe(true);
  });

  it('serves the original board, never a new one, when the switch fails', async () => {
    const { directory, port } = await workspace();
    const board = join(directory, 'pitchcrew.db');
    const facts = writeLegacyBoard(board);
    const daemon = await server.createDaemon({
      directory,
      port,
      seedSkills: false,
      ui: false,
      boardMigration: {
        files: {
          rename: (from, to) => {
            if (to === board) throw Object.assign(new Error('Fixture lock.'), { code: 'EPERM' });
            renameSync(from, to);
          },
        },
      },
    });
    daemons.push(daemon);
    expect(daemon.service.board.format).toBe(0);
    expect(daemon.service.board.get('card', facts.pending.cardId)).toMatchObject({
      state: 'awaiting_approval',
    });
    expect(existsSync(`${board}.migrating`)).toBe(false);
    expect(
      vi
        .mocked(console.log)
        .mock.calls.some(([line]) =>
          String(line).startsWith('Storage update skipped: the board file was in use.'),
        ),
    ).toBe(true);
  }, 15_000);

  it.each([
    ['a missing board beside its backup', 'recovery'],
    ['a board from a newer Pitchcrew', 'format'],
  ] as const)('refuses %s with a failed phase and exits', async (_label, kind) => {
    const { directory, port, argv } = await workspace();
    const board = join(directory, 'pitchcrew.db');
    if (kind === 'recovery') {
      writeLegacyBoard(join(directory, 'original.db'));
      linkSync(join(directory, 'original.db'), join(directory, 'pitchcrew.pre-migration.db'));
    } else {
      const db = new Database(board);
      db.pragma('user_version = 999');
      db.close();
    }
    const process = fakeProcess();
    void runDaemon(argv, process.host);
    await expect
      .poll(() => health(port).catch(() => null))
      .toMatchObject({
        phase: {
          id: 'failed',
          detail:
            kind === 'recovery'
              ? expect.stringContaining('pitchcrew.pre-migration.db')
              : expect.stringContaining('newer version of Pitchcrew'),
        },
      });
    expect(await process.exited).toBe(1);
    expect(existsSync(board)).toBe(kind === 'format');
    expect(await lockReleased(directory)).toBe(true);
  });

  it('an interactive start refuses a held board lease and the service waits for it', async () => {
    const { directory, port } = await workspace();
    const lease = await acquireBoardLease(directory, { wait: false });
    await expect(
      server.createDaemon({ directory, port, seedSkills: false, ui: false }),
    ).rejects.toBeInstanceOf(BoardLeaseBusyError);
    expect(existsSync(join(directory, 'pitchcrew.db'))).toBe(false);
    expect(await lockReleased(directory)).toBe(true);
    let ready = false;
    const waiting = server
      .createDaemon({ directory, port, seedSkills: false, ui: false, service: true })
      .then((daemon) => {
        ready = true;
        daemons.push(daemon);
        return daemon;
      });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(ready).toBe(false);
    expect(existsSync(join(directory, 'pitchcrew.db'))).toBe(false);
    lease.release();
    const daemon = await waiting;
    await daemon.close();
    daemons.splice(daemons.indexOf(daemon), 1);
    // Closing the board released the lease.
    (await acquireBoardLease(directory, { wait: false })).release();
  });
});

describe('board ownership', () => {
  const options = async () => {
    const { directory, port } = await workspace();
    return { directory, port, seedSkills: false, ui: false as const };
  };
  /** Free once no daemon in this process holds the board lease. */
  const leaseFree = async (directory: string) => {
    try {
      (await acquireBoardLease(directory, { wait: false })).release();
      return true;
    } catch (error) {
      if (error instanceof BoardLeaseBusyError) return false;
      throw error;
    }
  };
  /** A WAL board leaves WAL mode only when no other connection has it open. */
  const boardClosed = (directory: string) => {
    const db = new Database(join(directory, 'pitchcrew.db'), { fileMustExist: true, timeout: 0 });
    try {
      return db.pragma('journal_mode = DELETE', { simple: true }) === 'delete';
    } catch (error) {
      if ((error as { code?: string }).code === 'SQLITE_BUSY') return false;
      throw error;
    } finally {
      db.close();
    }
  };
  const fixtureFailure = () => {
    throw new Error('Fixture startup failure.');
  };

  it.each([
    ['its own lock', false],
    ['a supplied lock', true],
  ])(
    'a construction failure after the board opened closes it before the lease goes, with %s',
    async (_label, supplied) => {
      const daemon = await options();
      vi.spyOn(writing, 'writingGuide').mockImplementation(fixtureFailure);
      const lock = supplied
        ? await acquireDaemonLock(daemon.directory, { port: daemon.port, service: false })
        : undefined;
      await expect(server.createDaemon({ ...daemon, lock })).rejects.toThrow(
        'Fixture startup failure.',
      );
      expect(await leaseFree(daemon.directory)).toBe(true);
      expect(boardClosed(daemon.directory)).toBe(true);
      await lock?.release();
    },
  );

  it('a failure between construction and Fastify startup closes the board and frees the lease', async () => {
    const daemon = await options();
    vi.spyOn(remoteMcp, 'RemoteMcpAccess').mockImplementation(fixtureFailure);
    await expect(server.createDaemon(daemon)).rejects.toThrow('Fixture startup failure.');
    expect(await leaseFree(daemon.directory)).toBe(true);
    expect(boardClosed(daemon.directory)).toBe(true);
  });

  it.each([
    ['its own lock', false],
    ['a supplied lock', true],
  ])(
    'a crew that cannot close keeps the lease and the lock until a close succeeds, with %s',
    async (_label, supplied) => {
      const daemon = await options();
      const lock = supplied
        ? await acquireDaemonLock(daemon.directory, { port: daemon.port, service: false })
        : undefined;
      const started = await server.createDaemon({ ...daemon, lock });
      const shutdown = vi
        .spyOn(started.service, 'close')
        .mockRejectedValue(new Error('Some runs did not stop in time.'));
      await expect(started.close()).rejects.toThrow('Some runs did not stop in time.');
      expect(await leaseFree(daemon.directory)).toBe(false);
      expect(boardClosed(daemon.directory)).toBe(false);
      expect(await lockReleased(daemon.directory)).toBe(false);
      shutdown.mockRestore();
      await started.close();
      expect(await leaseFree(daemon.directory)).toBe(true);
      expect(boardClosed(daemon.directory)).toBe(true);
      expect(await lockReleased(daemon.directory)).toBe(true);
    },
  );

  it('a remote cleanup failure after the board closed frees both locks, and a retry repeats only the cleanup', async () => {
    const daemon = await options();
    const Real = remoteMcp.RemoteMcpAccess;
    let stops = 0;
    vi.spyOn(remoteMcp, 'RemoteMcpAccess').mockImplementation(
      class extends Real {
        override stop = async () => {
          if (++stops === 1) throw new Error('Fixture revocation failure.');
          return this.info();
        };
      },
    );
    const started = await server.createDaemon(daemon);
    const crewClose = vi.spyOn(started.service, 'close');
    await expect(started.close()).rejects.toThrow('Fixture revocation failure.');
    expect(await leaseFree(daemon.directory)).toBe(true);
    expect(boardClosed(daemon.directory)).toBe(true);
    expect(await lockReleased(daemon.directory)).toBe(true);
    await started.close();
    await started.close();
    expect(stops).toBe(2);
    expect(crewClose).toHaveBeenCalledOnce();
  });

  it.each([
    ['succeeds', false],
    ['fails too', true],
  ])(
    'an HTTP close failure still stops remote access, whose cleanup %s, before ownership goes',
    async (_label, remoteFails) => {
      const daemon = await options();
      const Real = remoteMcp.RemoteMcpAccess;
      let stops = 0;
      vi.spyOn(remoteMcp, 'RemoteMcpAccess').mockImplementation(
        class extends Real {
          override stop = async () => {
            stops++;
            if (remoteFails) throw new Error('Fixture revocation failure.');
            return this.info();
          };
        },
      );
      const started = await server.createDaemon(daemon);
      vi.spyOn(started.app, 'close').mockRejectedValueOnce(
        new Error('Fixture HTTP close failure.'),
      );
      await expect(started.close()).rejects.toThrow('Fixture HTTP close failure.');
      expect(stops).toBe(1);
      expect(await leaseFree(daemon.directory)).toBe(true);
      expect(boardClosed(daemon.directory)).toBe(true);
      expect(await lockReleased(daemon.directory)).toBe(true);
      await started.close().catch(() => {});
    },
  );

  /** Startup fails after construction and the crew cannot close: its board stays open. */
  const failWithBoardOpen = () => {
    vi.spyOn(remoteMcp, 'RemoteMcpAccess').mockImplementation(fixtureFailure);
    const held: { crew?: CrewContext; lease?: boardLease.BoardLease } = {};
    const close = lifecycle.close;
    vi.spyOn(lifecycle, 'close').mockImplementation(async (crew) => {
      held.crew = crew;
      throw new Error('Some runs did not stop in time.');
    });
    const acquire = boardLease.acquireBoardLease;
    vi.spyOn(boardLease, 'acquireBoardLease').mockImplementation(async (...args) => {
      const lease = await acquire(...args);
      held.lease ??= lease;
      return lease;
    });
    // The test process lets go of what a real process would keep until it exits.
    return async () => {
      await close(held.crew!);
      held.lease!.release();
    };
  };

  it('a failed start whose board cannot close keeps the lease and its own lock', async () => {
    const daemon = await options();
    const exit = failWithBoardOpen();
    await expect(server.createDaemon(daemon)).rejects.toThrow('Fixture startup failure.');
    expect(await leaseFree(daemon.directory)).toBe(false);
    expect(boardClosed(daemon.directory)).toBe(false);
    expect(await lockReleased(daemon.directory)).toBe(false);
    await exit();
  });

  it('the command line keeps its lock when a failed start cannot close the board', async () => {
    const { directory, argv } = await workspace();
    const exit = failWithBoardOpen();
    const process = fakeProcess();
    await runDaemon(argv, process.host);
    expect(await process.exited).toBe(1);
    expect(await lockReleased(directory)).toBe(false);
    expect(boardClosed(directory)).toBe(false);
    await exit();
  });
});

describe('a board lost after preparation', () => {
  it('refuses to start when the board disappears at the sealed boundary, keeping both files', async () => {
    const { directory, port } = await workspace();
    const board = join(directory, 'pitchcrew.db');
    writeLegacyBoard(board);
    const error = await server
      .createDaemon({
        directory,
        port,
        seedSkills: false,
        ui: false,
        boardMigration: {
          step: (name) => {
            if (name === 'sealed') unlinkSync(board);
          },
        },
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BoardRecoveryError);
    expect(existsSync(board)).toBe(false);
    expect(existsSync(`${board}.migrating`)).toBe(true);
    expect(existsSync(join(directory, 'pitchcrew.pre-migration.db'))).toBe(true);
    expect(await lockReleased(directory)).toBe(true);
  });

  it.each([
    ['no events table', 'CREATE TABLE entities (kind TEXT, id TEXT, json TEXT)'],
    [
      'both tables without the board columns',
      'CREATE TABLE events (id INTEGER PRIMARY KEY, json TEXT); CREATE TABLE entities (x)',
    ],
  ])(
    'keeps the migration files when a board with %s replaces the original before the switch',
    async (_label, schema) => {
      const { directory, port } = await workspace();
      const board = join(directory, 'pitchcrew.db');
      writeLegacyBoard(board);
      const error = await server
        .createDaemon({
          directory,
          port,
          seedSkills: false,
          ui: false,
          boardMigration: {
            step: (name) => {
              if (name !== 'sealed') return;
              unlinkSync(board);
              const replacement = new Database(board);
              replacement.exec(schema);
              replacement.close();
            },
          },
        })
        .catch((caught: unknown) => caught);
      const files = [board, `${board}.migrating`, join(directory, 'pitchcrew.pre-migration.db')];
      expect(error).toBeInstanceOf(BoardRecoveryError);
      expect((error as BoardRecoveryError).files).toEqual(files);
      expect(files.every((file) => existsSync(file))).toBe(true);
      expect(await lockReleased(directory)).toBe(true);
    },
  );

  it('refuses a board replaced with an empty file after preparation and writes nothing', async () => {
    const { directory, port } = await workspace();
    const board = join(directory, 'pitchcrew.db');
    writeLegacyBoard(board);
    const backup = join(directory, 'pitchcrew.pre-migration.db');
    const error = await server
      .createDaemon({
        directory,
        port,
        seedSkills: false,
        ui: false,
        boardMigration: {
          files: {
            rename: (from, to) => {
              renameSync(from, to);
              if (to !== board) return;
              unlinkSync(board);
              writeFileSync(board, '');
            },
          },
        },
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BoardRecoveryError);
    expect((error as BoardRecoveryError).files).toEqual([board, backup]);
    expect(statSync(board).size).toBe(0);
    expect(readFileSync(backup).subarray(0, 15).toString()).toBe('SQLite format 3');
    expect(await lockReleased(directory)).toBe(true);
  });
});

it('carries the migration result through recovery to the launcher', async () => {
  const { directory, port, argv } = await workspace();
  // An inline board with no roles: recovery checks runtimes, which the test holds.
  writeInlineBoard(join(directory, 'pitchcrew.db'));
  const gate = deferred();
  const entered = deferred();
  vi.spyOn(adapters.codex, 'detect').mockImplementation(async () => {
    entered.resolve();
    await gate.promise;
    return { id: 'codex', available: false, version: '', detail: 'Fixture.' };
  });
  const started = runDaemon(argv, fakeProcess().host);
  await entered.promise;
  const phases: DaemonBootPhase[] = [];
  const launched = prepareDaemon({
    settings: { directory, port },
    platform: null,
    health: () => health(port).catch(() => null),
    serviceStatus: async () => null,
    startService: async () => {},
    spawnDaemon: () => {
      throw new Error('The running daemon is reused.');
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
    log: () => {},
    onPhase: (phase) => phases.push(phase),
  });
  await expect.poll(() => phases.map((phase) => phase.id)).toContain('recovery');
  gate.resolve();
  expect(await launched).toMatchObject({ plan: { action: 'reuse' } });
  daemons.push((await started)!);
  expect(phases.find((phase) => phase.id === 'recovery')?.detail).toMatch(
    /^Board compacted: \d+ MB → \d+ MB\./,
  );
});

it('reports the migration result to a launcher whose first answer is ready', async () => {
  const { directory, port, argv } = await workspace();
  writeInlineBoard(join(directory, 'pitchcrew.db'));
  daemons.push((await runDaemon(argv, fakeProcess().host))!);
  const phases: DaemonBootPhase[] = [];
  expect(
    await prepareDaemon({
      settings: { directory, port },
      platform: null,
      health: () => health(port).catch(() => null),
      serviceStatus: async () => null,
      startService: async () => {},
      spawnDaemon: () => {
        throw new Error('The running daemon is reused.');
      },
      sleep: async () => {},
      log: () => {},
      onPhase: (phase) => phases.push(phase),
    }),
  ).toMatchObject({ plan: { action: 'reuse' } });
  expect(phases.map((phase) => phase.id)).toEqual(['probe', 'ready']);
  expect(phases[1]?.detail).toMatch(/^Board compacted: \d+ MB → \d+ MB\./);
});
