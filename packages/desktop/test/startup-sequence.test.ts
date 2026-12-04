import { expect, it, vi } from 'vitest';
import { runStartup } from '../src/startup-sequence.ts';

const deferred = () => {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};
/** Electron rejects loadURL with the network error code. */
const loadError = (code: string) => Object.assign(new Error(`${code} loading fixture`), { code });

it('starts the daemon while the startup page loads, then opens the app', async () => {
  const page = deferred();
  const order: string[] = [];
  const started = runStartup({
    showStartupPage: () => page.promise,
    prepare: async () => void order.push('prepare'),
    openApp: async () => void order.push('open'),
  });
  await vi.waitFor(() => expect(order).toEqual(['prepare']));
  page.resolve();
  await started;
  expect(order).toEqual(['prepare', 'open']);
});

it('fails startup at once when the startup page cannot load, without opening the app', async () => {
  const daemon = deferred();
  const openApp = vi.fn(async () => {});
  await expect(
    runStartup({
      showStartupPage: () => Promise.reject(loadError('ERR_FILE_NOT_FOUND')),
      prepare: () => daemon.promise,
      openApp,
    }),
  ).rejects.toThrow('ERR_FILE_NOT_FOUND');
  expect(openApp).not.toHaveBeenCalled();
});

it('fails startup when the app navigation fails', async () => {
  await expect(
    runStartup({
      showStartupPage: async () => {},
      prepare: async () => {},
      openApp: () => Promise.reject(loadError('ERR_CONNECTION_REFUSED')),
    }),
  ).rejects.toThrow('ERR_CONNECTION_REFUSED');
});

it('fails startup when the daemon cannot start', async () => {
  const openApp = vi.fn(async () => {});
  await expect(
    runStartup({
      showStartupPage: async () => {},
      prepare: () => Promise.reject(new Error('Fixture daemon failure.')),
      openApp,
    }),
  ).rejects.toThrow('Fixture daemon failure.');
  expect(openApp).not.toHaveBeenCalled();
});

it('does not treat a load replaced by a newer navigation as a failure', async () => {
  await expect(
    runStartup({
      showStartupPage: () => Promise.reject(loadError('ERR_ABORTED')),
      prepare: async () => {},
      openApp: () => Promise.reject(loadError('ERR_ABORTED')),
    }),
  ).resolves.toBeUndefined();
});
