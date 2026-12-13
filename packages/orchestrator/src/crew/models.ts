import { adapters, discoverModels, suggestedModels } from '@pitchcrew/adapters';
import {
  isRetiredRuntime,
  retiredRuntimeMessage,
  type RuntimeAdapter,
  type RuntimeHealth,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModelCatalog,
} from '@pitchcrew/core';
import type { CrewContext } from './types.ts';
import { runtimeModelsWithCustomDefinitions } from '../runtime-model-preferences/index.ts';
import { RuntimeConnectionReadError } from '../runtime-connections/store.ts';

const runtimeAdapters = (context: CrewContext) =>
  (Object.values(adapters) as RuntimeAdapter[]).filter(
    (adapter) => context.dev || adapter.id !== 'demo',
  );
const traits = (
  adapter: RuntimeAdapter,
  health?: Pick<RuntimeHealth, 'available' | 'version' | 'applicationSettingsProblem'>,
) => {
  // A missing installation can still be recommended for setup. A present one must pass
  // the adapter's version check, including when its version output is empty.
  const problem = health?.available
    ? (adapter.applicationIsolationProblem?.(health.version) ?? health.applicationSettingsProblem)
    : undefined;
  return {
    applicationIsolation: adapter.applicationIsolation === true && !problem,
    applicationIsolationProblem: problem,
    applicationSettingsProblem: health?.applicationSettingsProblem,
    customReasoning: adapter.customReasoning === true,
  };
};
const writeRuntime = (context: CrewContext, entry: RuntimeInfo) => {
  context.runtimes = context.runtimes.some((runtime) => runtime.id === entry.id)
    ? context.runtimes.map((runtime) => (runtime.id === entry.id ? entry : runtime))
    : [...context.runtimes, entry];
};
const saveLastHealth = (context: CrewContext, { id, available, version }: RuntimeInfo) => {
  const { store } = context.runtimeMaintenance;
  store.state.lastHealth[id] = { available, version, checkedAt: new Date().toISOString() };
  // Saved health only speeds up the next start; a failed write must not fail this one.
  try {
    store.save();
  } catch {}
};

const order = new WeakMap<
  CrewContext,
  { started: number; written: Map<RuntimeId, number>; installed: Set<RuntimeId> }
>();
const checksOf = (context: CrewContext) => {
  const checks = order.get(context) ?? {
    started: 0,
    written: new Map<RuntimeId, number>(),
    installed: new Set<RuntimeId>(),
  };
  order.set(context, checks);
  return checks;
};
/**
 * Whether a check in this process has found the runtime installed. A current answer counts too:
 * only saved health is unanswered, and it is always `checking`.
 */
export const answeredInstalled = (context: CrewContext, id: RuntimeId) => {
  const known = context.runtimes.find((runtime) => runtime.id === id);
  return checksOf(context).installed.has(id) || (!!known?.available && !known.checking);
};
/**
 * Starts one check of a runtime. Its result is written unless a check started later has already
 * written one, so a slow check never overwrites newer health. The first result written in this
 * process ends the runtime's `checking` state; only then can work launch on it.
 */
export const startRuntimeCheck = (context: CrewContext, id: RuntimeId) => {
  const checks = checksOf(context);
  const started = ++checks.started;
  const current = () => !context.closing && (checks.written.get(id) ?? 0) < started;
  const commit = (entry: RuntimeInfo) => {
    if (!current()) return false;
    checks.written.set(id, started);
    if (entry.available) checks.installed.add(id);
    const { checking: _, ...checked } = entry;
    writeRuntime(context, checked);
    if (!entry.timedOut) saveLastHealth(context, checked);
    return true;
  };
  return {
    current,
    commit,
    /** Health from an update, recovery, setup or sign-in check, over the known entry. */
    health: (health: RuntimeHealth & Partial<RuntimeInfo>) => {
      const known = context.runtimes.find((runtime) => runtime.id === id);
      if (!known) return false;
      const { timedOut: _, ...rest } = known;
      return commit({ ...rest, ...health, ...traits(adapters[id], health) });
    },
  };
};
type RuntimeCheck = ReturnType<typeof startRuntimeCheck>;

/** A check that failed leaves an unchecked runtime unavailable instead of on its saved health. */
const failCheck = (context: CrewContext, check: RuntimeCheck, adapter: RuntimeAdapter) => {
  const known = context.runtimes.find((runtime) => runtime.id === adapter.id);
  if (known && !known.checking) return;
  check.commit({
    id: adapter.id,
    available: false,
    version: known?.version ?? '',
    detail: 'Pitchcrew could not check this runtime. Recheck it in Settings > Runtimes.',
    ...traits(adapter),
    ...suggestedModels(adapter),
  });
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
      ...traits(adapter, health),
      ...suggestedModels(adapter, undefined, health?.version),
    };
  });
  context.runtimesPending = true;
  context.runtimeCheck = undefined;
};

/**
 * Starts the first runtime check after startup in the background, once; later calls return it.
 * Drains wait for it; the scheduler's next tick then drains in saved order. A runtime stays
 * checking, and cannot launch, until a check of it answers: one whose check failed becomes
 * unavailable, and one whose check timed out or met a sign-in or update keeps its last-known
 * entry and is checked again after a minute; only a second timeout marks it unavailable.
 */
export const checkRuntimesAfterStartup = (context: CrewContext): Promise<void> => {
  if (context.closing || !context.runtimesPending || context.runtimeCheck)
    return context.runtimeCheck ?? Promise.resolve();
  const check: Promise<void> = checkRuntimes(context, runtimeAdapters(context), 'startup')
    .catch(() => {})
    .finally(() => {
      // A newer startup (a repeated initialize) owns the pending state.
      if (context.runtimeCheck === check) context.runtimesPending = false;
    });
  context.runtimeCheck = check;
  return check;
};

const checkLater = (context: CrewContext, adapter: RuntimeAdapter) =>
  setTimeout(() => {
    const known = context.runtimes.find((runtime) => runtime.id === adapter.id);
    if (!context.closing && known?.checking)
      void checkRuntimes(context, [adapter], 'retry').catch(() => {});
  }, 60_000).unref();

/** Checks runtimes; startup and its retries give a runtime that has no answer a later check. */
const checkRuntimes = async (
  context: CrewContext,
  list: RuntimeAdapter[],
  attempt?: 'startup' | 'retry',
) => {
  const failures: unknown[] = [];
  // Every check settles before the batch does, so one failure cannot release the others.
  await Promise.allSettled(
    list.map(async (adapter) => {
      const check = startRuntimeCheck(context, adapter.id);
      let entry: RuntimeInfo | undefined;
      try {
        entry = await checkRuntime(context, adapter, check);
      } catch (error) {
        failures.push(error);
        failCheck(context, check, adapter);
        return;
      }
      const known = context.runtimes.find((runtime) => runtime.id === adapter.id);
      // A runtime with no answer yet is checked again when it timed out or an update held it.
      if (attempt && known?.checking && (!entry || (entry.timedOut && attempt === 'startup'))) {
        checkLater(context, adapter);
        if (entry)
          writeRuntime(context, {
            ...known,
            detail: 'Did not answer in time. Checking again shortly.',
          });
        return;
      }
      if (entry)
        check.commit(
          entry.timedOut && attempt
            ? { ...entry, detail: 'Did not answer in time. Recheck in Settings > Runtimes.' }
            : entry,
        );
    }),
  );
  const ids = Object.keys(adapters);
  context.runtimes = context.runtimes.toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  // A first run or Recheck all reports the failure; background checks leave it on the runtime.
  if (!attempt && failures.length) throw failures[0];
};

/** Checks one runtime; undefined when a newer check answered first or an update owns it. */
const checkRuntime = async (
  context: CrewContext,
  adapter: RuntimeAdapter,
  check: RuntimeCheck,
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
  // An older check must not invalidate the catalog a newer check already loaded.
  if (!check.current()) return undefined;
  const previous = context.runtimes.find((runtime) => runtime.id === adapter.id);
  if (previous?.version !== health.version || previous?.available !== health.available)
    context.modelCatalogs.delete(adapter.id);
  const cached = context.modelCatalogs.get(adapter.id);
  return {
    ...health,
    ...traits(adapter, health),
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
  if (isRetiredRuntime(id) || !adapters[id]) throw new Error(retiredRuntimeMessage(id));
  if (id === 'demo' && !context.dev)
    throw new Error('Demo runtime is only available in development mode.');
  if (context.closing) throw new Error('The workspace is closing.');
  const cached = context.modelCatalogs.get(id);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.catalog;
  const pending = context.modelRequests.get(id);
  if (pending) return pending;
  const request = (async () => {
    if (refresh) {
      const check = startRuntimeCheck(context, id);
      const health = await adapters[id].detect().catch((error: unknown) => {
        failCheck(context, check, adapters[id]);
        throw error;
      });
      check.health({ configurationError: undefined, ...health });
    }
    const runtime = context.runtimes.find((entry) => entry.id === id);
    const source = runtime && { available: runtime.available, version: runtime.version };
    const catalog = await discoverModels(
      adapters[id],
      runtime?.available ?? false,
      context.modelController.signal,
      runtime?.version,
    );
    return { catalog, source };
  })()
    .then(({ catalog, source }) => {
      // A newer check that found another version or availability owns the catalog now.
      const current = context.runtimes.find((entry) => entry.id === id);
      if (current?.available !== source?.available || current?.version !== source?.version)
        return catalog;
      context.modelCatalogs.set(id, { catalog, expiresAt: Date.now() + 5 * 60 * 1000 });
      context.runtimes = context.runtimes.map((entry) =>
        entry.id === id ? { ...entry, ...catalog } : entry,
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
  if (isRetiredRuntime(args[0]) || !adapters[args[0]])
    return Promise.reject(new Error(retiredRuntimeMessage(args[0])));
  return context.runtimeMaintenance
    .metadata(args[0], () => runtimeModelsPrepared(context, ...args))
    .then((catalog) => runtimeModelsWithCustomDefinitions(context.directory, args[0], catalog));
};
