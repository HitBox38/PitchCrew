import { fork, type ChildProcess } from 'node:child_process';
import type { DaemonBootPhase } from '@pitchcrew/core/desktop-startup';
import { join } from 'node:path';
import { bootstrapInfo, payloadRoot } from '@pitchcrew/orchestrator/install-versions';

/** A launcher startup step, checked before it reaches the startup page. */
const bootPhase = (message: Record<string, unknown>): DaemonBootPhase | undefined => {
  const { id, detail, progress } = message;
  if (typeof id !== 'string' || !id || id.length > 64) return;
  if (detail !== undefined && (typeof detail !== 'string' || detail.length > 200)) return;
  if (
    progress !== undefined &&
    (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1)
  )
    return;
  return {
    id,
    ...(detail !== undefined && { detail }),
    ...(progress !== undefined && { progress }),
  };
};

/**
 * A versioned Windows install runs its payload with the shell's stable Bun and the shared Chromium;
 * other installs keep everything in `resources/runtime`.
 */
export const packagedLayout = (resources: string) => {
  const info = bootstrapInfo();
  const shell = join(resources, 'runtime');
  return info
    ? {
        runtime: payloadRoot(resources, info.version),
        shell,
        browsers: join(resources, 'browsers'),
      }
    : { runtime: shell, shell, browsers: join(shell, 'browsers') };
};

export const startPackagedDaemon = async (
  resources: string,
  onPhase: (phase: DaemonBootPhase) => void = () => {},
) => {
  const { runtime, shell, browsers } = packagedLayout(resources);
  // The bundled launcher; its daemon runs dist/cli.js from the same flat bundle.
  launcher = fork(join(runtime, 'dist/launcher.js'), [], {
    execPath: join(shell, 'bun', process.platform === 'win32' ? 'bun.exe' : 'bun'),
    execArgv: ['--no-env-file', '--no-install'],
    cwd: runtime,
    windowsHide: true,
    env: {
      ...process.env,
      PITCHCREW_NODE_EXECUTABLE: join(
        runtime,
        'node',
        process.platform === 'win32' ? 'node.exe' : 'node',
      ),
      PLAYWRIGHT_BROWSERS_PATH: browsers,
    },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const child = launcher;
  return new Promise<string>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Local daemon launcher exited (${code}).`)));
    // Phases come first; the first URL settles startup. Anything malformed is ignored.
    const receive = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const fields = message as Record<string, unknown>;
      // The packaged app discards the launcher's stderr, so it reports why it is about to exit.
      if (fields.type === 'failed') {
        const { message: reason } = fields;
        if (typeof reason === 'string' && reason.trim() && reason.length <= 500) {
          child.off('message', receive);
          reject(new Error(reason.trim()));
        }
        return;
      }
      if (fields.type === 'phase') {
        const phase = bootPhase(fields);
        if (phase) onPhase(phase);
        return;
      }
      if (typeof fields.url !== 'string') return;
      child.off('message', receive);
      ownsDaemon = fields.ownsDaemon === true;
      canUpdate = fields.canUpdate === true;
      resolve(fields.url);
    };
    child.on('message', receive);
  });
};

export const stopPackagedDaemon = () => {
  if (launcher?.connected) launcher.send('stop');
};

export const requestDaemonUpdate = (
  action: 'prepare-update' | 'recover-update',
  version?: string,
) => {
  return new Promise<void>((resolve, reject) => {
    const child = launcher;
    if (!child?.connected) {
      reject(new Error('The daemon launcher is unavailable.'));
      return;
    }
    const request = ++requestId;
    const cleanup = () => {
      clearTimeout(timer);
      child.off('message', receive);
      child.off('exit', exited);
    };
    const receive = (message: unknown) => {
      if (
        !message ||
        typeof message !== 'object' ||
        !('request' in message) ||
        message.request !== request
      )
        return;
      cleanup();
      // Recovery can leave the launcher owning a daemon the background service ran before.
      if ('ownsDaemon' in message && typeof message.ownsDaemon === 'boolean')
        ownsDaemon = message.ownsDaemon;
      if ('ok' in message && message.ok === true) resolve();
      else reject(new Error('error' in message ? String(message.error) : 'Daemon handoff failed.'));
    };
    const exited = () => {
      cleanup();
      reject(new Error('The daemon launcher exited.'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Daemon handoff timed out.'));
    }, 65_000);
    child.on('message', receive);
    child.once('exit', exited);
    child.send({ action, request, version }, (error) => {
      if (error) {
        cleanup();
        reject(error);
      }
    });
  });
};

let launcher: ChildProcess | undefined;
let canUpdate = false;
let ownsDaemon = false;
let requestId = 0;

export const canUpdatePackagedDaemon = () => canUpdate;

export const ownsPackagedDaemon = () => ownsDaemon;
