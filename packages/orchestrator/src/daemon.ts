import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireDaemonLock, DaemonRunningError, probeDaemon } from './background/lock.ts';
import { capLogFile, captureServiceOutput, createRotatingLog } from './background/log.ts';
import { serviceFolderName } from './background/paths.ts';
import { resolveDaemonSettings } from './background/settings.ts';
import { boardLeftOpen, createDaemonBoot } from './boot.ts';
import { analyticsConfig } from './http/analytics.ts';

/** Process hooks of the command-line daemon; tests replace them so nothing exits the runner. */
export interface DaemonProcess {
  exit(code: number): void;
  /** Calls `stop` on a termination signal, or with `true` for the launcher's graceful IPC stop. */
  onStop(stop: (finishUpdates: boolean) => void): void;
  /** How long a stop waits for a cancelled initialization to settle; 10 s unless a test sets it. */
  stopWait?: number;
  /**
   * How long a failed start keeps answering health with its failure, whoever reads it: 15 s
   * unless a test sets it, so a launcher polling past an unrelated probe still sees why.
   */
  failureWait?: number;
}

const nodeProcess: DaemonProcess = {
  exit: (code) => process.exit(code),
  onStop: (stop) => {
    // Windows sends SIGHUP when Task Scheduler ends the task and closes its console.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
      process.on(signal, () => stop(false));
    // The packaged launcher uses IPC for graceful shutdown on Windows as well as Unix.
    process.on('message', (message) => {
      if (message === 'pitchcrew:stop') stop(true);
    });
  },
};

/**
 * Starts the daemon from the command line. A daemon started by the background service (--service)
 * always runs the production UI, logs to its data folder and waits while another daemon owns the
 * data folder or port; an interactive start refuses instead.
 *
 * The daemon listens right after it claims the data folder and answers health with its boot
 * phase while the server module loads and the board opens. From the lock to Fastify adopting the
 * listener, this function owns both: any failure answers health with a `failed` phase for a fixed
 * window, then closes the listener, releases the lock once and exits 1; a stop request exits 0. A stop during initialization cancels it and waits for it to
 * close the board before the lock is released. One that does not settle within the stop wait
 * may still own the board: the process exits without releasing the lock, and the next daemon
 * replaces the lock of the exited owner.
 */
export const runDaemon = async (
  argv: readonly string[],
  host: DaemonProcess = nodeProcess,
  load = () => import('./server.ts'),
) => {
  const { directory, port } = resolveDaemonSettings(process.env, argv);
  const service = argv.includes('--service');
  const dev = argv.includes('--dev') && !service;
  if (service) {
    const folder = join(directory, serviceFolderName);
    capLogFile(join(folder, 'launchd.log'));
    captureServiceOutput(createRotatingLog(join(folder, 'daemon.log')));
  }
  let announced = false;
  const blocked = async (message: string) => {
    if (!service) throw new Error(`${message} Open that address, or stop it first.`);
    if (!announced) console.log(`${message} The background service waits for it to stop.`);
    announced = true;
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  };
  await mkdir(directory, { recursive: true });
  let claimed: Awaited<ReturnType<typeof acquireDaemonLock>>;
  for (;;) {
    const running = await probeDaemon(port);
    if (running) {
      await blocked(
        `Pitchcrew is already running at http://127.0.0.1:${port}${running.service ? ' (background service)' : ''}.`,
      );
      continue;
    }
    try {
      // Claim the data folder before opening the board, so a second daemon cannot recover its runs.
      claimed = await acquireDaemonLock(directory, { port, service });
      break;
    } catch (error) {
      if (!(error instanceof DaemonRunningError)) throw error;
      await blocked(error.message);
    }
  }
  let released: Promise<void> | undefined;
  const lock = { ...claimed, release: () => (released ??= claimed.release()) };
  const boot = createDaemonBoot(port, service, service ? console.log : () => {});
  type Daemon = Awaited<ReturnType<Awaited<ReturnType<typeof load>>['createDaemon']>>;
  let daemon: Daemon | undefined;
  let starting: Promise<Daemon> | undefined;
  let closing = false;
  const stop = async (code: number, finishUpdates = false) => {
    if (closing) return;
    closing = true;
    boot.cancel();
    try {
      // Initialization owns the board until it settles; a cancelled one closes it on its way out.
      const stuck = Symbol('stuck');
      const started =
        daemon ??
        (await Promise.race([
          starting?.catch(() => undefined),
          new Promise<typeof stuck>((done) =>
            setTimeout(done, host.stopWait ?? 10_000, stuck).unref(),
          ),
        ]));
      if (started === stuck) boot.close();
      else if (started) {
        if (finishUpdates) await started.service.runtimeMaintenance.finishBeforeShutdown();
        await started.close();
      } else {
        boot.close();
        // A start that could not close its board keeps the lock until this process exits.
        if (!(await starting?.then(() => false, boardLeftOpen))) await lock.release();
      }
    } finally {
      host.exit(code);
    }
  };
  host.onStop((finishUpdates) => void stop(0, finishUpdates));
  try {
    await boot.listen();
    const { createDaemon } = await load();
    if (closing) return;
    starting = createDaemon({
      directory,
      port,
      dev,
      service,
      seedSkills: process.env.PITCHCREW_SEED_SKILLS !== '0',
      analytics: analyticsConfig(process.env, dev),
      runtimeAuthenticationChecks: true,
      runtimeUpdateChecks:
        process.env.PITCHCREW_UPDATE_CHECKS !== '0' &&
        process.env.PITCHCREW_RUNTIME_UPDATE_CHECKS !== '0',
      updates: { enabled: process.env.PITCHCREW_UPDATE_CHECKS !== '0', automatic: !dev },
      lock,
      boot,
    });
    daemon = await starting;
  } catch (error) {
    // stop() joins a cancelled initialization and finishes the shutdown.
    if (closing) return;
    const message =
      (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `Port ${port} is in use by another program. Set PITCHCREW_PORT to a free port.`
        : error instanceof Error
          ? error.message
          : String(error);
    console.error(message);
    // A launcher waiting on health shows why this start failed, such as a board it must not open.
    if (boot.server.listening) {
      boot.phase('failed', { detail: message });
      await new Promise((resolve) => setTimeout(resolve, host.failureWait ?? 15_000).unref());
    }
    await stop(1);
    return;
  }
  // A stop that arrived while the board opened closes this daemon.
  if (closing) return;
  console.log(
    `Pitchcrew${service ? ' background service' : ''} is ready at ${daemon.url}\nLocal data: ${directory}`,
  );
  return daemon;
};
