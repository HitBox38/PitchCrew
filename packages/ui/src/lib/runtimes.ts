import type { RuntimeId, RuntimeInfo } from '@pitchcrew/core';

/**
 * Whether a role's runtime can run isolated application work. A runtime missing from this
 * workspace (Demo in production) is left to the availability check that follows.
 */
export const isolatesApplications = (runtimes: readonly RuntimeInfo[], id: RuntimeId): boolean => {
  const runtime = runtimes.find((entry) => entry.id === id);
  return !runtime || runtime.applicationIsolation === true;
};

// Stored roles can outlive a runtime entry (notably Demo in production).
export const resolveRuntime = (runtimes: readonly RuntimeInfo[], id: RuntimeId): RuntimeInfo => {
  return (
    runtimes.find((runtime) => runtime.id === id) ?? {
      id,
      available: false,
      version: '',
      detail: 'This runtime is not available in this workspace.',
      models: [],
      modelSource: 'none',
      modelDetail:
        id === 'demo'
          ? 'Demo is only available in development. Choose a real runtime for this agent.'
          : 'This runtime is not available in this workspace. Choose another runtime.',
    }
  );
};

/**
 * Whether work can be sent to a runtime. One still being checked after the daemon started counts:
 * the daemon queues the work and starts it once the check answers.
 */
export const runtimeUsable = (runtimes: readonly RuntimeInfo[], id: RuntimeId): boolean =>
  runtimes.some((entry) => entry.id === id && (entry.available || entry.checking === true));
