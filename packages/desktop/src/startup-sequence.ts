/** Electron rejects a load replaced by a newer navigation with ERR_ABORTED; that is not a failure. */
const loaded = (load: Promise<unknown>) =>
  load.then(
    () => {},
    (error: unknown) => {
      if ((error as { code?: unknown } | null)?.code === 'ERR_ABORTED') return;
      throw error;
    },
  );

/**
 * The startup page loads while the daemon and native services start. A failed startup page, a
 * failed preparation step or a failed app navigation each fails startup; the page's failure does
 * so at once instead of after the daemon is ready.
 */
export const runStartup = async (steps: {
  showStartupPage: () => Promise<unknown>;
  prepare: () => Promise<void>;
  openApp: () => Promise<unknown>;
}) => {
  const shown = loaded(steps.showStartupPage());
  await Promise.race([steps.prepare(), shown.then(() => new Promise<never>(() => {}))]);
  await shown;
  await loaded(steps.openApp());
};
