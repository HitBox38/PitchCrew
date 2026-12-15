import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';

const start = async () => {
  await import('../src/main.ts');
  await vi.waitFor(() => expect(electron.windows).toHaveLength(1));
  const window = electron.windows[0];
  window.emit('ready-to-show');
  return window;
};

type TestApp = EventEmitter & {
  setName: Mock;
  setPath: Mock;
  setActivationPolicy: Mock;
  requestSingleInstanceLock: Mock;
  whenReady: Mock<() => Promise<void>>;
  quit: Mock;
  hide: Mock;
  exit: Mock;
  isPackaged: boolean;
  dock: { setIcon: Mock };
};

const electron = vi.hoisted(() => ({
  windows: [] as Array<
    EventEmitter & {
      show: ReturnType<typeof vi.fn>;
      focus: ReturnType<typeof vi.fn>;
      restore: ReturnType<typeof vi.fn>;
      minimize: Mock;
      close: ReturnType<typeof vi.fn>;
      isDestroyed: ReturnType<typeof vi.fn>;
    }
  >,
  app: undefined as unknown as TestApp,
  native: {
    dom: { install: vi.fn() },
    register: vi.fn(async () => {}),
    closeGuests: vi.fn<() => Promise<void>>(async () => {}),
    hasGuests: vi.fn(() => false),
  },
}));
vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: class extends EventEmitter {
    static getAllWindows = () => {
      return electron.windows;
    };
    show = vi.fn();
    focus = vi.fn();
    restore = vi.fn();
    minimize = vi.fn();
    close = vi.fn();
    isDestroyed = vi.fn(() => false);
    webContents = Object.assign(new EventEmitter(), {
      ipc: { handle: vi.fn() },
      setWindowOpenHandler: vi.fn(),
      send: vi.fn(),
      mainFrame: { url: '' },
    });
    loadURL = vi.fn(async (target: string) => {
      this.webContents.mainFrame.url = target;
    });
    constructor() {
      super();
      electron.windows.push(this);
    }
  },
  dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: Object.assign(new EventEmitter(), { handle: vi.fn() }),
  nativeImage: { createFromPath: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false },
  session: {
    defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
  },
  shell: {},
}));
vi.mock('../src/browser/lifecycle.ts', () => ({
  startNativeBrowsers: vi.fn(async () => electron.native),
}));
vi.mock('../src/smoke.ts', () => ({ installSmokeCheck: vi.fn() }));
vi.mock('../src/updates/index.ts', () => ({
  registerDesktopUpdates: vi.fn(async () => ({ isInstalling: () => false })),
}));
vi.mock('../src/packaged.ts', () => ({
  startPackagedDaemon: vi.fn(),
  stopPackagedDaemon: vi.fn(),
  ownsPackagedDaemon: vi.fn(() => false),
}));

beforeEach(() => {
  vi.resetModules();
  electron.windows = [];
  const app = electron.app ?? new EventEmitter();
  app.removeAllListeners();
  electron.app = Object.assign(app, {
    setName: vi.fn(),
    setPath: vi.fn(),
    setActivationPolicy: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    whenReady: vi.fn(async () => {}),
    quit: vi.fn(),
    hide: vi.fn(),
    exit: vi.fn(),
    isPackaged: false,
    dock: { setIcon: vi.fn() },
  });
  vi.stubEnv('PITCHCREW_SMOKE_FILE', '');
  vi.stubEnv('PITCHCREW_E2E_FILE', '');
  vi.stubEnv('PITCHCREW_SMOKE_VISIBLE', '');
  vi.stubEnv('PITCHCREW_URL', 'http://127.0.0.1:14420');
  vi.stubEnv('PITCHCREW_OWNS_DAEMON', '0');
  electron.native.hasGuests.mockReturnValue(false);
  electron.native.closeGuests.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each([false])(
  'normal startup and visible smoke debugging still show the app (smoke=%s)',
  async (smoke) => {
    if (smoke) {
      vi.stubEnv('PITCHCREW_SMOKE_FILE', '/tmp/pitchcrew-fixture/result.json');
      vi.stubEnv('PITCHCREW_SMOKE_VISIBLE', '1');
    }
    const window = await start();
    electron.app.emit('second-instance');
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(electron.app.setActivationPolicy).not.toHaveBeenCalled();
  },
);

test.each([
  ['win32', 'shutdown'],
  ['win32', 'minimize'],
  ['darwin', 'hide'],
  ['linux', 'cancel'],
] as const)('close prompt on %s handles %s before cleanup', async (platform, choice) => {
  const window = await start();
  vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }));
  const { ipcMain, dialog } = await import('electron');
  const { webContents } = window as unknown as StartupWindow;
  const event = { preventDefault: vi.fn() };
  window.emit('close', event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  ipcMain.emit(
    'pitchcrew:ask-on-close',
    { sender: webContents, senderFrame: webContents.mainFrame },
    true,
  );
  vi.mocked(dialog.showMessageBox)
    .mockClear()
    .mockResolvedValue({
      response: choice === 'shutdown' ? 0 : choice === 'cancel' ? 2 : 1,
      checkboxChecked: false,
    });
  window.emit('close', event);
  window.emit('close', event);
  await Promise.resolve();
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(dialog.showMessageBox).toHaveBeenCalledOnce();
  expect(dialog.showMessageBox).toHaveBeenCalledWith(
    window,
    expect.objectContaining({
      buttons: ['Shut down', platform === 'darwin' ? 'Hide Pitchcrew' : 'Minimize', 'Cancel'],
    }),
  );
  expect(electron.app.hide).toHaveBeenCalledTimes(choice === 'hide' ? 1 : 0);
  expect(electron.native.closeGuests).not.toHaveBeenCalled();
  expect(window.minimize).toHaveBeenCalledTimes(choice === 'minimize' ? 1 : 0);
  expect(electron.app.quit).toHaveBeenCalledTimes(choice === 'shutdown' ? 1 : 0);
  if (choice === 'shutdown') {
    electron.app.emit('before-quit', event);
    window.emit('close', event);
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
  }
});

test('Windows logoff dismisses the prompt and only a confirmed session end bypasses close', async () => {
  const window = await start();
  const { ipcMain, dialog } = await import('electron');
  const { webContents } = window as unknown as StartupWindow;
  ipcMain.emit(
    'pitchcrew:ask-on-close',
    { sender: webContents, senderFrame: webContents.mainFrame },
    true,
  );
  const show = vi
    .mocked(dialog.showMessageBox)
    .mockClear()
    .mockResolvedValue({ response: 0, checkboxChecked: false });
  const event = { preventDefault: vi.fn() };
  window.emit('close', event);
  window.emit('query-session-end');
  expect(show.mock.calls[0].at(-1)).toMatchObject({ signal: { aborted: true } });
  await new Promise((resolve) => setImmediate(resolve));
  window.emit('close', event);
  expect(show).toHaveBeenCalledTimes(2);
  window.emit('session-end');
  window.emit('close', event);
  await Promise.resolve();
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(electron.app.quit).not.toHaveBeenCalled();
});

test('closing a hidden window waits for owned browser captures before native destruction', async () => {
  vi.stubEnv('PITCHCREW_SMOKE_FILE', '/tmp/pitchcrew-fixture/result.json');
  const window = await start();
  let finish!: () => void;
  electron.native.hasGuests.mockReturnValue(true);
  electron.native.closeGuests.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const event = { preventDefault: vi.fn() };
  window.emit('close', event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(window.close).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(window.close).toHaveBeenCalledOnce());
  expect(window.show).not.toHaveBeenCalled();
  expect(window.focus).not.toHaveBeenCalled();
});

test('quitting waits for owned browser cleanup before allowing the normal app quit', async () => {
  await start();
  let finish!: () => void;
  electron.native.hasGuests.mockReturnValue(true);
  electron.native.closeGuests.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const event = { preventDefault: vi.fn() };
  electron.app.emit('before-quit', event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(electron.app.quit).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(electron.app.quit).toHaveBeenCalledOnce());
  expect(electron.app.exit).not.toHaveBeenCalled();
});

type StartupWindow = EventEmitter & {
  loadURL: Mock;
  webContents: EventEmitter & {
    setWindowOpenHandler: Mock;
    send: Mock;
    mainFrame: { url: string };
  };
};
const packagedStart = async () => {
  electron.app.isPackaged = true;
  const packaged = await import('../src/packaged.ts');
  let answer!: (url: string) => void;
  vi.mocked(packaged.startPackagedDaemon).mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await import('../src/main.ts');
  await vi.waitFor(() => expect(electron.windows).toHaveLength(1));
  return { window: electron.windows[0] as unknown as StartupWindow, answer, packaged };
};

test('shows the local startup page before the daemon answers and refuses page navigations until the app opens', async () => {
  const { window, answer, packaged } = await packagedStart();
  expect(window.loadURL).toHaveBeenCalledOnce();
  expect(window.loadURL.mock.calls[0][0]).toMatch(/^file:.*\/startup\/index\.html$/);
  const openHandler = window.webContents.setWindowOpenHandler.mock.calls[0][0];
  expect(openHandler({ url: 'https://example.invalid' })).toEqual({ action: 'deny' });
  const navigation = { preventDefault: vi.fn() };
  window.webContents.emit('will-navigate', navigation, 'http://127.0.0.1:14421/');
  expect(navigation.preventDefault).toHaveBeenCalledOnce();
  const onPhase = vi.mocked(packaged.startPackagedDaemon).mock.calls[0][1]!;
  onPhase({ id: 'board' });
  expect(window.webContents.send).toHaveBeenLastCalledWith('pitchcrew:boot:phase', [
    expect.objectContaining({ id: 'board' }),
  ]);
  answer('http://127.0.0.1:14421');
  await vi.waitFor(() => expect(window.loadURL).toHaveBeenLastCalledWith('http://127.0.0.1:14421'));
  const appNavigation = { preventDefault: vi.fn() };
  window.webContents.emit('will-navigate', appNavigation, 'http://127.0.0.1:14421/settings');
  expect(appNavigation.preventDefault).not.toHaveBeenCalled();
});

test('marks the failed step on the startup page before the native error dialog', async () => {
  electron.app.isPackaged = true;
  const packaged = await import('../src/packaged.ts');
  vi.mocked(packaged.startPackagedDaemon).mockImplementation(async (_resources, onPhase) => {
    onPhase?.({ id: 'spawn' });
    throw new Error('Fixture daemon failure.');
  });
  await import('../src/main.ts');
  const { dialog } = await import('electron');
  await vi.waitFor(() =>
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      'Pitchcrew could not start',
      'Fixture daemon failure.',
    ),
  );
  const window = electron.windows[0] as unknown as StartupWindow;
  expect(window.webContents.send).toHaveBeenLastCalledWith('pitchcrew:boot:phase', [
    expect.objectContaining({ id: 'spawn', error: 'Fixture daemon failure.' }),
  ]);
  expect(electron.app.quit).toHaveBeenCalled();
});
