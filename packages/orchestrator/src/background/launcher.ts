import type { BackgroundServicePlatform, BackgroundServiceStatus } from '@pitchcrew/core';
import type { DaemonBootPhase } from '@pitchcrew/core/desktop-startup';
import { samePath } from './paths.ts';
import type { DaemonSettings } from './settings.ts';

/**
 * A booting daemon still owns its folder and port; it is reused, never duplicated. A disabled
 * service cannot be started (Task Scheduler refuses to run a disabled task), so the launcher
 * spawns its own daemon instead.
 */
export const planDaemon = (
  health: DaemonHealth | null,
  service: ServiceView | null,
  settings: DaemonSettings,
  platform: BackgroundServicePlatform | null,
): DaemonPlan => {
  if (health) return { action: 'reuse', owner: health.service ? 'service' : 'other' };
  if (
    platform &&
    service?.installed &&
    service.enabled &&
    service.port === settings.port &&
    samePath(platform, service.directory, settings.directory)
  )
    return { action: 'start-service' };
  return { action: 'spawn' };
};

const probeTimeout = 1000;

/** Finds, starts or spawns the daemon for the desktop window and waits until it is ready. */
export const prepareDaemon = async (deps: LauncherDeps) => {
  const now = deps.now ?? (() => performance.now());
  const budget = deps.budgetMs ?? 120_000;
  let reported = '';
  const report = (phase: DaemonBootPhase) => {
    const key = JSON.stringify([phase.id, phase.detail, phase.progress]);
    if (key === reported) return;
    reported = key;
    deps.onPhase?.(phase);
  };
  /**
   * The daemon must answer within the budget. After that, the deadline moves with every advance
   * (a new phase or higher progress), so a slow phase that keeps advancing never times out and a
   * stuck one fails one budget after its last advance. A probe without an answer advances nothing.
   * Sleeps and probes end by the deadline, and an answer that arrives after it is not accepted.
   */
  const waitForDaemon = async (
    first: DaemonHealth | null,
    exited = new Promise<number | null>(() => {}),
  ) => {
    let code: number | null | undefined;
    void exited.then((value) => {
      code = value;
    });
    let deadline = now() + budget;
    let last: DaemonBootPhase | undefined;
    for (let health = first; ;) {
      if (now() >= deadline) throw new DaemonWaitTimeout();
      if (health) {
        if (health.ready !== false) {
          // A poll that skipped the migration phases still reports their result.
          if (health.phase?.detail) report(health.phase);
          return;
        }
        const phase = health.phase ?? { id: 'starting' };
        if (phase.id === 'failed')
          throw new Error(phase.detail || 'The local daemon could not start.');
        if (!last || phase.id !== last.id || (phase.progress ?? 0) > (last.progress ?? 0))
          deadline = now() + budget;
        last = phase;
        report(phase);
      }
      if (code !== undefined) throw new Error(`The local daemon exited (${code}).`);
      await Promise.race([deps.sleep(Math.min(200, deadline - now())), exited]);
      const remaining = deadline - now();
      health =
        code === undefined && remaining > 0
          ? await Promise.race([
              deps.health(Math.min(probeTimeout, remaining)),
              exited.then(() => null),
            ])
          : null;
    }
  };
  report({ id: 'probe' });
  const health = await deps.health(probeTimeout);
  const service = health ? null : await deps.serviceStatus().catch(() => null);
  const plan = planDaemon(health, service, deps.settings, deps.platform);
  if (plan.action === 'reuse') {
    if (plan.owner === 'service') deps.log('Using the daemon run by the background service.');
    await waitForDaemon(health).catch((error: unknown) => {
      throw error instanceof DaemonWaitTimeout
        ? new Error('The running daemon did not become ready.')
        : error;
    });
    return { plan, child: null };
  }
  if (plan.action === 'start-service') {
    deps.log('Starting the background service.');
    report({ id: 'service-start' });
    await deps.startService();
    try {
      await waitForDaemon(null);
    } catch (error) {
      if (!(error instanceof DaemonWaitTimeout)) throw error;
      throw new Error(
        'The background service did not start its daemon. Check bun run service logs, or remove the service with bun run service uninstall.',
      );
    }
    return { plan, child: null };
  }
  report({ id: 'spawn' });
  const child = deps.spawnDaemon();
  const exited = child.once
    ? new Promise<number | null>((resolve) => child.once!('exit', resolve))
    : undefined;
  try {
    await waitForDaemon(null, exited);
  } catch (error) {
    child.kill();
    throw error instanceof DaemonWaitTimeout
      ? new Error('The local daemon did not become ready.')
      : error;
  }
  return { plan, child };
};

class DaemonWaitTimeout extends Error {}

export interface DaemonHealth {
  app: 'pitchcrew';
  service: boolean;
  version?: string;
  /** Absent in daemons before boot phases; they answer only once ready. */
  ready?: boolean;
  phase?: DaemonBootPhase;
}

/**
 * How the desktop launcher gets a daemon. Only a daemon the launcher spawned is stopped when the
 * window closes; a running daemon or the background service keeps running.
 */
export type DaemonPlan =
  | { action: 'reuse'; owner: 'service' | 'other' }
  | { action: 'start-service' }
  | { action: 'spawn' };

type ServiceView = Pick<BackgroundServiceStatus, 'installed' | 'enabled' | 'directory' | 'port'>;

export const stopsOnExit = (plan: DaemonPlan) => plan.action === 'spawn';

export interface LauncherDeps {
  settings: DaemonSettings;
  platform: BackgroundServicePlatform | null;
  /** Answers null when the daemon gives no health answer within `timeoutMs`. */
  health(timeoutMs: number): Promise<DaemonHealth | null>;
  serviceStatus(): Promise<ServiceView | null>;
  startService(): Promise<void>;
  /** A spawned daemon; an early exit fails the wait at once. */
  spawnDaemon(): {
    kill(): void;
    once?(event: 'exit', listener: (code: number | null) => void): unknown;
  };
  sleep(ms: number): Promise<void>;
  log(message: string): void;
  /** Launcher and daemon boot phases, reported only when they change. */
  onPhase?(phase: DaemonBootPhase): void;
  /** Monotonic milliseconds; defaults to performance.now(). */
  now?(): number;
  /** First-answer budget and inactivity deadline after each advance. */
  budgetMs?: number;
}
