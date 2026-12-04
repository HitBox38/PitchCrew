import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserWindow, NativeImage } from 'electron';
import { app, clipboard } from 'electron';
import { afterEach, expect, test, vi } from 'vitest';
import { installSmokeCheck } from '../src/smoke.ts';
import { smokeStreamPartials, smokeStreamPrefix } from '../src/smoke-stream.ts';

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { quit: vi.fn(), exit: vi.fn() }),
  nativeTheme: { themeSource: 'system' },
  clipboard: { readText: vi.fn() },
}));
vi.mock('node:fs', () => ({ writeFileSync: vi.fn() }));
vi.mock('node:fs/promises', () => ({ writeFile: vi.fn() }));
const startupPage = 'file:///fixture/app/dist/startup/index.html';
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test('only acknowledges known streaming checkpoints in the isolated smoke folder', async () => {
  vi.stubEnv('PITCHCREW_SMOKE_FILE', '/tmp/pitchcrew-fixture/result.json');
  vi.mocked(writeFile).mockResolvedValue();
  const webContents = new EventEmitter();
  const window = Object.assign(new EventEmitter(), {
    isVisible: () => false,
    isFocused: () => false,
    webContents,
  });
  installSmokeCheck(window as unknown as BrowserWindow, {} as NativeImage, startupPage);
  for (const message of ['Unrelated console message', `${smokeStreamPrefix}unknown checkpoint`])
    webContents.emit('console-message', { message });
  expect(writeFile).not.toHaveBeenCalled();
  webContents.emit('console-message', { message: smokeStreamPrefix + smokeStreamPartials[0] });
  expect(writeFile).toHaveBeenCalledWith(
    join('/tmp/pitchcrew-fixture', 'stream-ack.txt'),
    smokeStreamPartials[0],
  );
});

test.each(['none', 'show', 'focus'])(
  'smoke screenshots stay hidden and evidence records %s events',
  async (event) => {
    vi.useFakeTimers();
    vi.stubEnv('PITCHCREW_SMOKE_FILE', '/tmp/pitchcrew-fixture/result.json');
    const configuration = '{\n  "mcpServers": {\n    "pitchcrew": {}\n  }\n}';
    vi.mocked(clipboard.readText).mockResolvedValue(configuration.replaceAll('\n', '\r\n'));
    const capturePage = vi.fn(async () => ({ toPNG: () => Buffer.from('fixture') }));
    // The app check ignores the startup page's load; this fixture shows the app document.
    const loaded: Array<() => Promise<void> | void> = [];
    const window = Object.assign(new EventEmitter(), {
      isVisible: () => false,
      isFocused: () => false,
      getContentSize: vi.fn(() => [1440, 960]),
      setContentSize: vi.fn(),
      webContents: Object.assign(new EventEmitter(), {
        getURL: () => 'http://127.0.0.1:4417/',
        on(event: string, listener: () => Promise<void>) {
          if (event === 'did-finish-load') loaded.push(listener);
          return this;
        },
        executeJavaScript: vi.fn(async () => ({
          appUpdatesReady: true,
          sheetChecks: {},
          interactionChecks: { externalMcpConfiguration: configuration },
        })),
        capturePage,
      }),
    });
    installSmokeCheck(
      window as unknown as BrowserWindow,
      { isEmpty: () => false } as NativeImage,
      startupPage,
    );
    if (event !== 'none') window.emit(event);
    const complete = Promise.all(loaded.map((listener) => listener()));
    await vi.runAllTimersAsync();
    await complete;
    expect(app.exit).not.toHaveBeenCalled();
    expect(window.setContentSize.mock.calls).toEqual([
      [1024, 768],
      [1440, 960],
      [1024, 768],
      [1440, 960],
    ]);
    expect(capturePage).toHaveBeenCalledTimes(6);
    for (const args of capturePage.mock.calls)
      expect(args).toEqual([undefined, { stayHidden: true }]);
    const evidence = vi
      .mocked(writeFile)
      .mock.calls.find(([path]) => path === process.env.PITCHCREW_SMOKE_FILE);
    expect(JSON.parse(evidence![1] as string).windowStayedHidden).toBe(event === 'none');
    expect(JSON.parse(evidence![1] as string).interactionChecks).toEqual({
      externalMcpCopied: true,
    });
    expect(clipboard.readText).toHaveBeenCalledOnce();
  },
);
