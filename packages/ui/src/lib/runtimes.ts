import type { Role, RuntimeId, RuntimeInfo } from '@pitchcrew/core';
import { runtimeLabel } from './labels.ts';

/**
 * Whether a role's runtime can run isolated application work. A runtime missing from this
 * workspace (Demo in production) is left to the availability check that follows.
 */
export const isolatesApplications = (runtimes: readonly RuntimeInfo[], id: RuntimeId): boolean => {
  const runtime = runtimes.find((entry) => entry.id === id);
  return !runtime || runtime.applicationIsolation === true;
};

/** Names the agent and the runtime that keep it from application work; null when it can run. */
export const isolationBlocker = (
  runtimes: readonly RuntimeInfo[],
  role: Pick<Role, 'name' | 'runtime'>,
): string | null => {
  if (isolatesApplications(runtimes, role.runtime)) return null;
  const problem = runtimes.find((entry) => entry.id === role.runtime)?.applicationIsolationProblem;
  return problem
    ? `${role.name} can’t start. ${problem}`
    : `${role.name} runs on ${runtimeLabel(role.runtime)}, which can’t isolate application work. Choose an isolated runtime for ${role.name} in Crew.`;
};

const seatWork = {
  scout: 'fit checks and brief extraction',
  writer: 'packet drafts',
  reviewer: 'packet reviews',
} as const;

/** Crew warning for an application seat set to a runtime that cannot isolate application work. */
export const seatIsolationWarning = (
  runtimes: readonly RuntimeInfo[],
  seat: keyof typeof seatWork | 'chat',
  runtime: RuntimeId,
): string | null => {
  if (seat === 'chat' || isolatesApplications(runtimes, runtime)) return null;
  const problem = runtimes.find((entry) => entry.id === runtime)?.applicationIsolationProblem;
  if (problem) return `This agent’s ${seatWork[seat]} won’t start. ${problem}`;
  const isolated = runtimes
    .filter((entry) => entry.available && entry.applicationIsolation)
    .map((entry) => runtimeLabel(entry.id));
  const next = isolated.length
    ? `Choose ${new Intl.ListFormat('en', { type: 'disjunction' }).format(isolated)} for this seat.`
    : 'Install a runtime that isolates application work in Settings.';
  return `${runtimeLabel(runtime)} can’t isolate application work, so this agent’s ${seatWork[seat]} won’t start. ${next}`;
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
