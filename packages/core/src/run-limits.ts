// Zod-free, safe to import from the UI bundle.

/**
 * Every ordinary production runtime turn stops this long after it starts. Drafting, research and
 * high-effort reasoning need the same budget as browser work. Setup can put the runtime deadline
 * after `startedAt + runtimeTimeLimit`, so the approval UI uses an estimate:
 * show it as "about HH:MM", never as a guaranteed time.
 */
export const runtimeTimeLimit = 30 * 60 * 1000;

export class RuntimeTimeoutError extends Error {
  readonly code = 'ETIMEDOUT';
  constructor() {
    super(`Pitchcrew stopped the runtime after its ${runtimeTimeLimit / 60_000}-minute limit.`);
  }
}

export interface RuntimeUsageLimit {
  runtime: import('./states.ts').RuntimeId;
  resetAt: string | null;
  detail: string;
}
export class RuntimeLimitError extends Error {
  readonly code = 'PITCHCREW_RUNTIME_LIMIT';
  constructor(readonly limit: RuntimeUsageLimit) {
    super(limit.detail);
    this.name = 'RuntimeLimitError';
  }
}
