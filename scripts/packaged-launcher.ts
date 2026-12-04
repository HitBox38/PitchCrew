import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  boardOpenedFile,
  readState,
  updateState,
} from '../packages/orchestrator/src/install-versions.ts';
import { installResources } from '../packages/orchestrator/src/install-layout.ts';
import { lockFileName } from '../packages/orchestrator/src/background/paths.ts';
import {
  currentPlatform,
  currentServiceSpec,
  nodeServiceHost,
} from '../packages/orchestrator/src/background/host.ts';
import { createBackgroundService } from '../packages/orchestrator/src/background/index.ts';
import { prepareDaemon, stopsOnExit } from '../packages/orchestrator/src/background/launcher.ts';
import {
  lockHeld,
  parseDaemonLock,
  probeDaemon,
  windowsProcessStart,
  wroteLock,
} from '../packages/orchestrator/src/background/lock.ts';
import { resolveDaemonSettings } from '../packages/orchestrator/src/background/settings.ts';
import { createUpdateHandoff } from '../packages/orchestrator/src/background/update-handoff.ts';
import {
  markUpdateRestart,
  verifyUpdateRestart,
} from '../packages/orchestrator/src/background/update-restart.ts';
import { readAppBuild } from '../packages/orchestrator/src/app-updates/build.ts';

let daemon: ChildProcess | null | undefined;
let handoff: ReturnType<typeof createUpdateHandoff> | undefined;
let settings: ReturnType<typeof resolveDaemonSettings>;
let stopping = false;
const phase = (id: string, extra: { detail?: string; progress?: number } = {}) =>
  process.send?.({ type: 'phase', id, ...extra, elapsedMs: Math.round(performance.now()) });
const stop = async (graceful = false) => {
  if (stopping) return;
  stopping = true;
  const owned = daemon;
  if (graceful && owned?.connected && owned.exitCode === null) {
    const exited = new Promise((resolve) => owned.once('exit', resolve));
    owned.send('pitchcrew:stop');
    await exited;
  } else owned?.kill();
  process.exit(0);
};
process.on('disconnect', () => void stop());
process.on('message', async (message: unknown) => {
  if (message === 'stop') {
    void stop(true);
    return;
  }
  if (
    !handoff ||
    !message ||
    typeof message !== 'object' ||
    !('action' in message) ||
    (message.action !== 'prepare-update' && message.action !== 'recover-update') ||
    !('request' in message)
  )
    return;
  try {
    if (message.action === 'prepare-update') {
      await markUpdateRestart(
        settings.directory,
        'version' in message && typeof message.version === 'string' ? message.version : undefined,
      );
      await handoff.prepare();
    } else {
      await handoff.recover();
      // Only this build's daemon may take the window back; another one keeps the startup error.
      await verifyUpdateRestart(
        settings.directory,
        await readAppBuild(),
        `http://127.0.0.1:${settings.port}`,
      );
    }
    process.send?.({ request: message.request, ok: true });
  } catch (error) {
    process.send?.({
      request: message.request,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
/**
 * After a rollback, the version whose trial failed can still run: the login task may have started
 * it before the rollback was written. It is found by the data-folder lock it holds before it
 * answers, or by its health version, and stopped (the service, else the lock's process) before
 * this version starts. If it opened the board meanwhile, the update moves forward instead: older
 * versions cannot read what it wrote.
 */
const stopFailedTrial = async (service: ReturnType<typeof createBackgroundService> | null) => {
  const failed = installResources && readState(installResources)?.failed?.version;
  if (!installResources || !failed || existsSync(boardOpenedFile(installResources, failed))) return;
  // The failed version's lock, while the process that wrote it still holds the folder: Windows
  // reuses process IDs, so a live ID alone can belong to an unrelated process now.
  const writers = new Set<string>();
  const holder = async () => {
    const lock = parseDaemonLock(
      await readFile(join(settings.directory, lockFileName), 'utf8').catch(() => ''),
    );
    if (lock?.version !== failed || lock.pid === process.pid || !(await lockHeld(lock)))
      return null;
    const key = `${lock.pid} ${lock.startedAt}`;
    if (!writers.has(key)) {
      if (!wroteLock(lock, await windowsProcessStart(lock.pid))) return null;
      writers.add(key);
    }
    return lock;
  };
  const health = await probeDaemon(settings.port);
  const lock = await holder();
  if (!lock && health?.version !== failed) return;
  phase('rollback');
  // Only this installation's task: one that now runs another workspace is left alone.
  if ((lock?.service || health?.service) && (await service?.matchesRuntime()))
    await service?.stop();
  // Read again: only a process that still holds the folder as the failed version is stopped.
  const current = await holder();
  if (current)
    try {
      process.kill(current.pid);
    } catch {
      // Already gone.
    }
  const running = async () =>
    (await probeDaemon(settings.port, 200))?.version === failed || !!(await holder());
  for (let i = 0; i < 150 && (await running()); i++)
    await new Promise((resolve) => setTimeout(resolve, 200));
  const resources = installResources;
  const crossed = updateState(resources, (state) =>
    state?.failed?.version === failed && existsSync(boardOpenedFile(resources, failed))
      ? { current: failed }
      : null,
  );
  if (crossed) {
    throw new Error(
      `Pitchcrew ${failed} opened your board while it was being stopped, so this earlier version cannot open it. Reopen Pitchcrew to continue with ${failed}.`,
    );
  }
  if (await running())
    throw new Error(
      `Pitchcrew ${failed} is still running and could not be stopped. Restart your computer, then reopen Pitchcrew.`,
    );
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
try {
  settings = resolveDaemonSettings(process.env);
  const spec = currentServiceSpec(settings);
  const service = spec && createBackgroundService(spec, nodeServiceHost);
  await stopFailedTrial(service);
  const spawnDaemon = () => {
    daemon = spawn(
      process.execPath,
      [
        '--no-env-file',
        '--no-install',
        process.env.PITCHCREW_BUNDLE ? 'dist/cli.js' : 'packages/orchestrator/src/cli.ts',
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
        windowsHide: true,
      },
    );
    daemon.on('error', (error) => {
      console.error(error);
      process.exit(1);
    });
    return daemon;
  };
  const { plan } = await prepareDaemon({
    settings,
    platform: currentPlatform(),
    health: (timeout) => probeDaemon(settings.port, timeout),
    serviceStatus: async () => (service ? service.status() : null),
    startService: async () => service?.start(),
    spawnDaemon,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: console.log,
    onPhase: ({ id, ...extra }) => phase(id, extra),
  });
  daemon = stopsOnExit(plan) ? daemon : null;
  handoff = createUpdateHandoff({
    plan,
    matchesService: async () =>
      !process.env.APPIMAGE && !!service && (await service.matchesRuntime()),
    externalService: async () => {
      if (!service) return false;
      const status = await service.status();
      return status.installed && status.port === settings.port;
    },
    stopService: async () => service?.stop(),
    startService: async () => service?.start(),
    stopOwned: async () => {
      const owned = daemon;
      if (!owned || owned.exitCode !== null) return;
      const exited = new Promise((resolve) => owned.once('exit', resolve));
      owned.send('pitchcrew:stop');
      let timer;
      try {
        await Promise.race([
          exited,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('The daemon did not finish shutdown.')),
              30_000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    startOwned: async () => {
      if (!daemon || daemon.exitCode !== null) spawnDaemon();
    },
    answers: async () => !!(await probeDaemon(settings.port)),
    ready: async () => {
      const health = await probeDaemon(settings.port);
      return !!health && health.ready !== false;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  const url = `http://127.0.0.1:${settings.port}`;
  phase('verify-update');
  await verifyUpdateRestart(settings.directory, await readAppBuild(), url);
  phase('ready');
  process.send?.({ url, ownsDaemon: !!daemon, canUpdate: await handoff.available() });
} catch (error) {
  console.error(error);
  daemon?.kill();
  process.exit(1);
}
