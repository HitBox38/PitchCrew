import type { DaemonPlan } from './launcher.ts';

export interface UpdateHandoffDependencies {
  plan: DaemonPlan;
  matchesService(): Promise<boolean>;
  externalService?(): Promise<boolean>;
  /** False when the service can no longer be started (a disabled login task); unknown is true. */
  serviceEnabled?(): Promise<boolean>;
  stopService(): Promise<void>;
  startService(): Promise<void>;
  stopOwned(): Promise<void>;
  startOwned(): Promise<void>;
  answers(): Promise<boolean>;
  /** Whether a daemon answers and has opened its board. */
  ready(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now?(): number;
}

/** Recovery answers within the desktop's 65-second wait, its build check included. */
const recoverWithin = 45_000;

/** Leaves external daemons alone and keeps service restart policy under its service manager. */
export const createUpdateHandoff = (deps: UpdateHandoffDependencies) => {
  let stopped = false;
  /** Who runs the daemon now; recovery can move a disabled service's daemon to the launcher. */
  let owner: 'launcher' | 'service' | 'external' =
    deps.plan.action === 'spawn'
      ? 'launcher'
      : deps.plan.action === 'start-service' || deps.plan.owner === 'service'
        ? 'service'
        : 'external';
  const available = async () =>
    (owner === 'launcher' && !(await deps.externalService?.())) ||
    (owner === 'service' && (await deps.matchesService()));
  return {
    available,
    prepare: async () => {
      if (!(await available()))
        throw new Error('Close the separately running daemon before updating.');
      // Remember partial stops as well, so failures can recover the previous runtime.
      stopped = true;
      if (owner === 'service') await deps.stopService();
      else await deps.stopOwned();
      for (let i = 0; i < 120; i++) {
        if (!(await deps.answers())) return;
        await deps.sleep(250);
      }
      throw new Error('The daemon did not stop. The update was not installed.');
    },
    recover: async () => {
      if (!stopped) return;
      const now = deps.now ?? Date.now;
      // One deadline for starting the daemon and waiting for it.
      const deadline = now() + recoverWithin;
      // A service disabled while its daemon ran cannot start it again; the launcher runs one, and
      // owns it from then on (later updates stop it, and it stops with the window).
      if (owner === 'service' && (await deps.serviceEnabled?.()) === false) owner = 'launcher';
      if (owner === 'service') await deps.startService();
      else await deps.startOwned();
      // An early listener answers before the board opens; only a ready daemon has recovered.
      while (now() < deadline) {
        if (await deps.ready()) {
          stopped = false;
          return;
        }
        await deps.sleep(250);
      }
      throw new Error('The previous daemon could not restart.');
    },
  };
};
