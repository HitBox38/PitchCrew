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
  clearUpdateRestart,
  markUpdateRestart,
  verifyServingBuild,
  verifyUpdateRestart,
} from '../packages/orchestrator/src/background/update-restart.ts';
import { readAppBuild } from '../packages/orchestrator/src/app-updates/build.ts';

let daemon: ChildProcess | null | undefined;
let handoff: ReturnType<typeof createUpdateHandoff> | undefined;
let settings: ReturnType<typeof resolveDaemonSettings>;
let stopping = false;
let readyDetail: string | undefined;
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
let failing = false;
/** Exits after telling the desktop why: the packaged app discards this process's stderr. */
const fail = async (error: unknown) => {
  if (failing) return;
  failing = true;
  console.error(error);
  daemon?.kill();
  const message = (error instanceof Error ? error.message : String(error)).trim().slice(0, 500);
  await Promise.race([
    new Promise<void>((resolve) => {
      if (!process.send) return resolve();
      try {
        process.send({ type: 'failed', message }, () => resolve());
      } catch {
        resolve();
      }
    }),
    new Promise((resolve) => setTimeout(resolve, 1000)),
  ]);
  process.exit(1);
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
      // Only this build's daemon may take the window back, whatever the marker says now; another
      // one keeps the startup error. A source launch without a known commit has no exact identity.
      const build = await readAppBuild();
      if (build.commit) await verifyServingBuild(build, `http://127.0.0.1:${settings.port}`);
      await clearUpdateRestart(settings.directory);
    }
    // Recovery can leave the launcher owning the daemon (a service disabled while it ran).
    process.send?.({ request: message.request, ok: true, ownsDaemon: !!daemon });
  } catch (error) {
    process.send?.({
      request: message.request,
      ok: false,
      ownsDaemon: !!daemon,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
/**
 * After a rollback, the version whose trial failed can still run: the login task may have started
 * it before the rollback was written. It is found by the data-folder lock it holds before it
 * answers, or by its health version, and only the process that wrote that lock is stopped before
 * this version starts; a login task whose daemon that was runs the current version when it next
 * starts. Startup fails if the failed version still runs. If it opened the board meanwhile, the
 * update moves forward instead: older versions cannot read what it wrote.
 */
const stopFailedTrial = async () => {
  const failed = installResources && readState(installResources)?.failed?.version;
  if (!installResources || !failed || existsSync(boardOpenedFile(installResources, failed))) return;
  // The failed version's lock while its process holds the folder; `writer` also requires that the
  // process is the one that wrote it, since Windows reuses process IDs.
  const holder = async (writer: boolean) => {
    const lock = parseDaemonLock(
      await readFile(join(settings.directory, lockFileName), 'utf8').catch(() => ''),
    );
    if (lock?.version !== failed || lock.pid === process.pid || !(await lockHeld(lock)))
      return null;
    return !writer || wroteLock(lock, await windowsProcessStart(lock.pid)) ? lock : null;
  };
  const health = await probeDaemon(settings.port);
  if (!(await holder(false)) && health?.version !== failed) return;
  phase('rollback');
  // Checked just before the kill, so a writer that exited meanwhile is never mistaken.
  const writer = await holder(true);
  if (writer)
    try {
      process.kill(writer.pid);
    } catch {
      // Already gone.
    }
  const running = async () =>
    (await probeDaemon(settings.port, 200))?.version === failed || !!(await holder(false));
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
  await stopFailedTrial();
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
    daemon.on('error', (error) => void fail(error));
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
    onPhase: ({ id, ...extra }) => {
      if (id === 'ready') readyDetail = extra.detail;
      phase(id, extra);
    },
  });
  daemon = stopsOnExit(plan) ? daemon : null;
  handoff = createUpdateHandoff({
    plan,
    matchesService: async () =>
      !process.env.APPIMAGE && !!service && (await service.matchesRuntime()),
    // A disabled service cannot restart a daemon behind the update, so it does not block one.
    externalService: async () => {
      if (!service) return false;
      const status = await service.status();
      return status.installed && status.enabled && status.port === settings.port;
    },
    serviceEnabled: async () =>
      !service ||
      (await service.status().then(
        (status) => status.enabled,
        () => true,
      )),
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
  // The startup page shows the last step's detail, so the migration result stays on it.
  phase('ready', { detail: readyDetail });
  process.send?.({ url, ownsDaemon: !!daemon, canUpdate: await handoff.available() });
} catch (error) {
  await fail(error);
}
