import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireDaemonLock, DaemonRunningError, probeDaemon } from './background/lock.ts';
import { capLogFile, captureServiceOutput, createRotatingLog } from './background/log.ts';
import { serviceFolderName } from './background/paths.ts';
import { resolveDaemonSettings } from './background/settings.ts';
import { createDaemonBoot } from './boot.ts';
import { analyticsConfig } from './http/analytics.ts';

/** Process hooks of the command-line daemon; tests replace them so nothing exits the runner. */
export interface DaemonProcess {
  exit(code: number): void;
  /** Calls `stop` on a termination signal, or with `true` for the launcher's graceful IPC stop. */
  onStop(stop: (finishUpdates: boolean) => void): void;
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
 * listener, this function owns both: any failure closes the listener, releases the lock once and
 * exits 1; a stop request exits 0.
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
  let daemon: Awaited<ReturnType<Awaited<ReturnType<typeof load>>['createDaemon']>> | undefined;
  let closing = false;
  const stop = async (code: number, finishUpdates = false) => {
    if (closing) return;
    closing = true;
    try {
      if (daemon) {
        if (finishUpdates) await daemon.service.runtimeMaintenance.finishBeforeShutdown();
        await daemon.close();
      } else {
        boot.close();
        await lock.release();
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
    daemon = await createDaemon({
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
  } catch (error) {
    console.error(
      (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `Port ${port} is in use by another program. Set PITCHCREW_PORT to a free port.`
        : error instanceof Error
          ? error.message
          : error,
    );
    await stop(1);
    return;
  }
  // A stop that arrived while the board opened has already released the lock and exited.
  if (closing) {
    await daemon.close();
    return;
  }
  console.log(
    `Pitchcrew${service ? ' background service' : ''} is ready at ${daemon.url}\nLocal data: ${directory}`,
  );
  return daemon;
};
