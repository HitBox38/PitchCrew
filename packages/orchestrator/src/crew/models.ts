import { adapters, discoverModels, suggestedModels } from '@pitchcrew/adapters';
import {
  type RuntimeAdapter,
  type RuntimeHealth,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModelCatalog,
} from '@pitchcrew/core';
import type { CrewContext } from './types.ts';
import { runtimeModelsWithCustomDefinitions } from '../runtime-model-preferences/index.ts';
import { RuntimeConnectionReadError } from '../runtime-connections/store.ts';

const checks = new WeakMap<CrewContext, Map<RuntimeId, number>>();
/**
 * Starts one version check of a runtime and returns whether it is still the latest, so a slow
 * background check never overwrites a later Recheck, update or sign-in result.
 */
export const latestRuntimeCheck = (context: CrewContext, id: RuntimeId) => {
  const generations = checks.get(context) ?? new Map<RuntimeId, number>();
  checks.set(context, generations);
  const generation = (generations.get(id) ?? 0) + 1;
  generations.set(id, generation);
  return () => !context.closing && generations.get(id) === generation;
};

const runtimeAdapters = (context: CrewContext) =>
  (Object.values(adapters) as RuntimeAdapter[]).filter(
    (adapter) => context.dev || adapter.id !== 'demo',
  );
const traits = (adapter: RuntimeAdapter) => ({
  applicationIsolation: adapter.applicationIsolation === true,
  customReasoning: adapter.customReasoning === true,
});
const writeRuntime = (context: CrewContext, entry: RuntimeInfo) => {
  context.runtimes = context.runtimes.some((runtime) => runtime.id === entry.id)
    ? context.runtimes.map((runtime) => (runtime.id === entry.id ? entry : runtime))
    : [...context.runtimes, entry];
};
const saveLastHealth = (context: CrewContext, entries: RuntimeInfo[]) => {
  if (!entries.length) return;
  const { store } = context.runtimeMaintenance;
  const checkedAt = new Date().toISOString();
  for (const { id, available, version } of entries)
    store.state.lastHealth[id] = { available, version, checkedAt };
  // Saved health only speeds up the next start; a failed write must not fail this one.
  try {
    store.save();
  } catch {}
};

/**
 * Writes the result of a runtime's current check. Work may launch on it from now on, so it ends
 * the runtime's startup hold and its pending timeout recheck. Callers check the generation first.
 */
const commitRuntime = (context: CrewContext, entry: RuntimeInfo, save: boolean) => {
  const { checking: _, ...checked } = entry;
  writeRuntime(context, checked);
  const retry = context.runtimeRetries?.get(entry.id);
  if (retry !== undefined) {
    clearTimeout(retry);
    context.runtimeRetries!.delete(entry.id);
  }
  if (save && !entry.timedOut) saveLastHealth(context, [checked]);
};

/** Commits health from an update, recovery or sign-in check that is still the latest one. */
export const commitRuntimeHealth = (context: CrewContext, id: RuntimeId, health: RuntimeHealth) => {
  const known = context.runtimes.find((runtime) => runtime.id === id);
  if (known) commitRuntime(context, { ...known, ...health }, true);
};

/** A check that failed leaves an unchecked runtime unavailable instead of on its saved health. */
const failCheck = (context: CrewContext, adapter: RuntimeAdapter) => {
  const known = context.runtimes.find((runtime) => runtime.id === adapter.id);
  if (known && !known.checking) return;
  commitRuntime(
    context,
    {
      id: adapter.id,
      available: false,
      version: known?.version ?? '',
      detail: 'Pitchcrew could not check this runtime. Recheck it in Settings > Runtimes.',
      ...traits(adapter),
      ...suggestedModels(adapter),
    },
    false,
  );
};

/**
 * Shows the last-known runtimes while the first check runs after startup, without starting a
 * process. Saved health is for display only: queues, routines and launches wait for that check,
 * and a runtime without saved health shows as being checked, not as missing.
 */
export const restoreRuntimes = (context: CrewContext) => {
  const saved = context.runtimeMaintenance.store.state.lastHealth;
  context.runtimes = runtimeAdapters(context).map((adapter) => {
    const health = saved[adapter.id];
    return {
      id: adapter.id,
      available: health?.available ?? false,
      version: health?.version ?? '',
      detail: 'Checking…',
      checking: true,
      ...traits(adapter),
      ...suggestedModels(adapter, undefined, health?.version),
    };
  });
  context.runtimesPending = true;
  context.runtimeCheck = undefined;
};

/**
 * Starts the first runtime check after startup in the background, once; later calls return it.
 * Work waits for it; the scheduler's next tick then drains in saved order. Each runtime stays
 * held until a current check of it answers: one whose check failed becomes unavailable, and one
 * whose check timed out keeps its last-known entry, cannot launch and is checked once more after
 * a minute; only a second timeout marks it unavailable.
 */
export const checkRuntimesAfterStartup = (context: CrewContext): Promise<void> => {
  if (context.closing || !context.runtimesPending || context.runtimeCheck)
    return context.runtimeCheck ?? Promise.resolve();
  const check: Promise<void> = checkRuntimes(context, runtimeAdapters(context), true)
    .catch(() => {})
    .finally(() => {
      // A newer startup (a repeated initialize) owns the pending state.
      if (context.runtimeCheck !== check) return;
      context.runtimesPending = false;
    });
  context.runtimeCheck = check;
  return check;
};

const retryAfterTimeout = (context: CrewContext, adapter: RuntimeAdapter) => {
  const retries = (context.runtimeRetries ??= new Map());
  const timer = setTimeout(() => {
    void checkRuntimes(context, [adapter], 'retry')
      .catch(() => {})
      .finally(() => {
        if (retries.get(adapter.id) === timer) retries.delete(adapter.id);
      });
  }, 60_000);
  timer.unref();
  retries.set(adapter.id, timer);
};

const checkRuntimes = async (
  context: CrewContext,
  list: RuntimeAdapter[],
  startup: boolean | 'retry' = false,
) => {
  const fresh: { entry: RuntimeInfo; latest: () => boolean }[] = [];
  const failures: unknown[] = [];
  // Every check settles before the batch does, so one failure cannot release the others.
  await Promise.allSettled(
    list.map(async (adapter) => {
      const latest = latestRuntimeCheck(context, adapter.id);
      let entry: RuntimeInfo | undefined;
      try {
        entry = await checkRuntime(context, adapter, latest);
      } catch (error) {
        failures.push(error);
        if (latest()) failCheck(context, adapter);
        return;
      }
      if (!entry || !latest()) return;
      if (entry.timedOut && startup === true) {
        retryAfterTimeout(context, adapter);
        const known = context.runtimes.find((runtime) => runtime.id === adapter.id);
        if (known)
          writeRuntime(context, {
            ...known,
            detail: 'Did not answer in time. Checking again shortly.',
          });
        return;
      }
      if (entry.timedOut && startup === 'retry') {
        commitRuntime(
          context,
          { ...entry, detail: 'Did not answer in time. Recheck in Settings > Runtimes.' },
          false,
        );
        return;
      }
      commitRuntime(context, entry, false);
      if (!entry.timedOut) fresh.push({ entry, latest });
    }),
  );
  const order = Object.keys(adapters);
  context.runtimes = context.runtimes.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  // A Recheck that finished during the batch has saved newer health; keep it.
  saveLastHealth(
    context,
    fresh.filter(({ latest }) => latest()).map(({ entry }) => entry),
  );
  // A first run or Recheck all reports the failure; background checks leave it on the runtime.
  if (startup === false && failures.length) throw failures[0];
};

/** Checks one runtime; undefined when a newer check superseded it or an update owns it. */
const checkRuntime = async (
  context: CrewContext,
  adapter: RuntimeAdapter,
  latest: () => boolean,
): Promise<RuntimeInfo | undefined> => {
  if (context.runtimeMaintenance.isUpdating(adapter.id))
    // The update verifies the runtime when it finishes; until then it stays held.
    return context.runtimes.some((entry) => entry.id === adapter.id)
      ? undefined
      : {
          // Startup may recover a surviving installer before this daemon has checked it.
          id: adapter.id,
          available: false,
          version: '',
          detail: 'This runtime is being set up or updated. Wait for verification.',
          ...traits(adapter),
          ...suggestedModels(adapter),
        };
  const health = await context.runtimeMaintenance
    .metadata(adapter.id, () => adapter.detect())
    .catch(async (error: unknown) => {
      if (!(error instanceof RuntimeConnectionReadError)) throw error;
      const installation = await context.runtimeMaintenance.metadata(
        adapter.id,
        () => adapter.detect(),
        { installationOnly: true },
      );
      return {
        ...installation,
        available: false,
        configurationError: {
          code: 'credentials_unreadable' as const,
          message: error.message,
          installationAvailable: installation.available,
        },
      };
    });
  // A superseded check must not invalidate the catalog a newer check already loaded.
  if (!latest()) return undefined;
  const previous = context.runtimes.find((runtime) => runtime.id === adapter.id);
  if (previous?.version !== health.version || previous?.available !== health.available)
    context.modelCatalogs.delete(adapter.id);
  const cached = context.modelCatalogs.get(adapter.id);
  return {
    ...health,
    ...traits(adapter),
    ...(health.available && cached && cached.expiresAt > Date.now()
      ? cached.catalog
      : suggestedModels(adapter, undefined, health.version)),
  };
};

export const detect = async (context: CrewContext): Promise<RuntimeInfo[]> => {
  // Runtimes that no longer apply (Demo outside development) leave the list.
  const list = runtimeAdapters(context);
  context.runtimes = context.runtimes.filter((runtime) =>
    list.some((adapter) => adapter.id === runtime.id),
  );
  await checkRuntimes(context, list);
  return context.runtimes;
};
const runtimeModelsPrepared = async (
  context: CrewContext,
  id: RuntimeId,
  refresh: boolean = false,
): Promise<RuntimeModelCatalog> => {
  if (id === 'demo' && !context.dev)
    throw new Error('Demo runtime is only available in development mode.');
  if (context.closing) throw new Error('The workspace is closing.');
  const cached = context.modelCatalogs.get(id);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.catalog;
  const pending = context.modelRequests.get(id);
  if (pending) return pending;
  const request = (async () => {
    if (refresh) {
      // A manual Recheck supersedes any startup check still running for this runtime.
      const latest = latestRuntimeCheck(context, id);
      const health = await adapters[id].detect().catch((error: unknown) => {
        if (latest()) failCheck(context, adapters[id]);
        throw error;
      });
      const known = context.runtimes.find((runtime) => runtime.id === id);
      if (latest() && known)
        commitRuntime(context, { ...known, configurationError: undefined, ...health }, true);
    }
    const runtime = context.runtimes.find((entry) => entry.id === id);
    return discoverModels(
      adapters[id],
      runtime?.available ?? false,
      context.modelController.signal,
      runtime?.version,
    );
  })()
    .then((catalog) => {
      context.modelCatalogs.set(id, { catalog, expiresAt: Date.now() + 5 * 60 * 1000 });
      context.runtimes = context.runtimes.map((runtime) =>
        runtime.id === id ? { ...runtime, ...catalog } : runtime,
      );
      return catalog;
    })
    .finally(() => context.modelRequests.delete(id));
  context.modelRequests.set(id, request);
  return request;
};

export const runtimeModels = (
  context: CrewContext,
  ...args: Parameters<CrewContext['runtimeModels']>
): Promise<RuntimeModelCatalog> => {
  return context.runtimeMaintenance
    .metadata(args[0], () => runtimeModelsPrepared(context, ...args))
    .then((catalog) => runtimeModelsWithCustomDefinitions(context.directory, args[0], catalog));
};
