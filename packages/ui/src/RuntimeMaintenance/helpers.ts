import type {
  RuntimeAuthentication,
  RuntimeInfo,
  RuntimeUpdateInfo,
  RuntimeMaintenanceState,
  Run,
} from '@pitchcrew/core';
import { settingsTime } from '@/lib/settings-time.ts';

/** Presentation only: keep complete provider metadata intact for compatibility and diagnostics. */
export const runtimeVersionLabel = (version: string): string =>
  version.match(/(?:^|[^\d])(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)/)?.[1] ??
  version
    .split(/\r?\n/)
    .find((line) => line.trim())
    ?.trim() ??
  'Not installed';

export const runtimeNeedsAttention = (
  runtime: RuntimeInfo,
  state?: RuntimeMaintenanceState,
): boolean => {
  if (runtime.id === 'demo') return false;
  if (runtime.configurationError || runtime.usageLimit) return true;
  const operation = state?.updates.find((entry) => entry.id === runtime.id)?.operation;
  if (operation?.stage === 'failed' || operation?.stage === 'interrupted') return true;
  if (!runtime.available && !runtime.version) return false;
  return (
    !runtime.available ||
    !!state?.authentication.some(
      (entry) => entry.runtime === runtime.id && entry.result.status === 'missing',
    )
  );
};

export const runtimeOverview = (
  runtimes: RuntimeInfo[],
  state?: RuntimeMaintenanceState,
): string | undefined => {
  const attention = runtimes.filter((runtime) => runtimeNeedsAttention(runtime, state)).length;
  const updates = runtimeUpdateCount(runtimes, state?.updates);
  const parts = [
    attention
      ? `${attention} ${attention === 1 ? 'runtime needs' : 'runtimes need'} attention`
      : '',
    updates ? `${updates} ${updates === 1 ? 'update' : 'updates'} available` : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join(' · ')}.` : undefined;
};

export const runtimeUpdateCount = (runtimes: RuntimeInfo[], updates: RuntimeUpdateInfo[] = []) => {
  const installed = new Set(
    runtimes
      .filter((runtime) => runtime.id !== 'demo' && (runtime.available || !!runtime.version))
      .map((runtime) => runtime.id),
  );
  return updates.filter((update) => installed.has(update.id) && update.status === 'available')
    .length;
};

/** Chip tones from the shared vocabulary; an empty tone is a neutral chip. */
export type RuntimeTone = '' | 'ochre' | 'plum' | 'primary';

export const runtimeStatus = (
  runtime: RuntimeInfo,
  update?: RuntimeUpdateInfo,
): { label: string; tone: RuntimeTone } => {
  if (runtime.usageLimit) return { label: 'Usage limit reached', tone: 'ochre' };
  if (runtime.id === 'demo') return { label: 'Scripted demo', tone: '' };
  if (runtime.configurationError)
    return { label: 'Recover authentication settings', tone: 'ochre' };
  if (!runtime.version) return { label: 'Not installed', tone: '' };
  if (!runtime.available) return { label: 'Incompatible version', tone: 'ochre' };
  if (update?.operation && !update.operation.finishedAt) return { label: 'Updating', tone: 'plum' };
  if (update?.status === 'available')
    return {
      label: `Update available${update.latestVersion ? `: ${update.latestVersion}` : ''}`,
      tone: 'primary',
    };
  if (update?.status === 'current') return { label: 'Up to date', tone: '' };
  if (update?.status === 'unknown') return { label: 'Update check unavailable', tone: '' };
  return { label: 'Compatible', tone: '' };
};

/** Sign-in is a separate fact: needed, confirmed for every checked model, or not checked. */
export const signInStatus = (
  runtime: RuntimeInfo,
  results: { result: RuntimeAuthentication }[],
): { label: string; tone: RuntimeTone } | null => {
  if (runtime.id === 'demo' || runtime.configurationError || !runtime.version || !runtime.available)
    return null;
  if (results.some(({ result }) => result.status === 'missing'))
    return { label: 'Sign-in needed', tone: 'ochre' };
  if (results.length && results.every(({ result }) => result.status === 'authenticated'))
    return { label: 'Signed in', tone: '' };
  return { label: 'Sign-in not checked', tone: '' };
};

/** The most recent update check across runtimes, for the section heading. */
export const lastRuntimeCheck = (updates: RuntimeUpdateInfo[] = []) =>
  updates.reduce<string | null>(
    (latest, update) =>
      update.checkedAt && (!latest || update.checkedAt > latest) ? update.checkedAt : latest,
    null,
  );

/**
 * An unverifiable sign-in stops mattering once this runtime and model finish a run after the
 * check: that run proves the CLI is authenticated, so the warning would only mislead.
 */
export const authenticationNotice = (
  auth: RuntimeAuthentication | undefined,
  runs: Run[],
  runtime: string,
  model: string,
) => {
  if (!auth || auth.status === 'authenticated') return null;
  if (
    auth.status === 'unknown' &&
    runs.some(
      (run) =>
        run.status === 'completed' &&
        run.runtime === runtime &&
        (run.configuration?.role.model ?? model) === model &&
        !!run.finishedAt &&
        run.finishedAt >= auth.checkedAt,
    )
  )
    return null;
  return auth;
};

export const runtimeUpdateCheckLine = (update?: RuntimeUpdateInfo): string | null => {
  if (!update?.checkedAt) return null;
  const verified =
    update.lastSuccessAt && update.lastSuccessAt !== update.checkedAt
      ? `. Last verified ${settingsTime(update.lastSuccessAt)}`
      : '';
  return `Last checked ${settingsTime(update.checkedAt)}${verified}.`;
};

export const runtimeDetailsState = (
  runtime: RuntimeInfo,
  update: RuntimeUpdateInfo | undefined,
  authentication: RuntimeMaintenanceState['authentication'],
) => {
  const running = !!update?.operation && !update.operation.finishedAt;
  const failed =
    update?.operation?.stage === 'failed' || update?.operation?.stage === 'interrupted';
  const missingAuth = authentication.filter((entry) => entry.result.status === 'missing');
  const otherAuth = authentication.filter((entry) => entry.result.status !== 'missing');
  const canRecheck = runtime.id !== 'demo';
  const uncheckedSignIn = !authentication.length && runtime.available && canRecheck;
  const manualCommand = update?.manualCommand && !failed ? update.manualCommand : null;
  const checkLine = runtimeUpdateCheckLine(update);
  return {
    running,
    missingAuth,
    otherAuth,
    canRecheck,
    uncheckedSignIn,
    manualCommand,
    checkLine,
  };
};
