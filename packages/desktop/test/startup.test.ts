import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { installBootPage } from '../src/boot-page.ts';
import { bootChannels } from '../src/boot-channels.ts';
import { installStartupTiming } from '../src/startup.ts';
import { phaseLabel, phaseState, phaseStatus } from '../startup/phases.ts';

const startupPage = 'file:///fixture/app/dist/startup/index.html';
const fixture = (daemonReadyMs = () => 2000) => {
  const mainFrame = { url: 'http://127.0.0.1:4417/' };
  const webContents = Object.assign(new EventEmitter(), { mainFrame, send: vi.fn() });
  const window = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false });
  installStartupTiming(window as unknown as BrowserWindow, 'http://127.0.0.1:4417', daemonReadyMs);
  const receive = vi.mocked(ipcMain.handle).mock.lastCall![1];
  const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
  return { window, webContents, event, receive };
};
const navigate = (webContents: EventEmitter, url: string) =>
  webContents.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false });

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
afterEach(() => vi.restoreAllMocks());

it('measures from native process start, rejects other senders and subframes, and consumes once', () => {
  vi.spyOn(process, 'uptime').mockReturnValue(5);
  const f = fixture();
  expect(f.receive({ ...f.event, sender: {} } as IpcMainInvokeEvent)).toBeNull();
  expect(
    f.receive({ ...f.event, senderFrame: { url: 'http://127.0.0.1:4417/' } } as IpcMainInvokeEvent),
  ).toBeNull();
  expect(f.receive(f.event)).toEqual({ duration_ms: 5000, daemon_ready_ms: 2000 });
  expect(f.receive(f.event)).toBeNull();
});

it('rejects an unexpected origin without consuming the valid measurement', () => {
  const f = fixture();
  f.webContents.mainFrame.url = 'https://example.com';
  expect(f.receive(f.event)).toBeNull();
  f.webContents.mainFrame.url = 'http://127.0.0.1:4417/';
  expect(f.receive(f.event)).toMatchObject({ daemon_ready_ms: 2000 });
});

it.each(['reload', 'closed'])('does not treat %s as a new process launch', (action) => {
  const f = fixture();
  navigate(f.webContents, 'http://127.0.0.1:4417/');
  if (action === 'reload') navigate(f.webContents, 'http://127.0.0.1:4417/');
  else f.window.emit('closed');
  expect(f.receive(f.event)).toBeNull();
});

it('leaves the measurement to the first app document after the startup page, and reads the daemon time late', () => {
  let daemonReadyMs = 0;
  const f = fixture(() => daemonReadyMs);
  navigate(f.webContents, startupPage);
  navigate(f.webContents, 'http://127.0.0.1:4417/');
  daemonReadyMs = 1234;
  expect(f.receive(f.event)).toMatchObject({ daemon_ready_ms: 1234 });
});

const bootFixture = () => {
  const mainFrame = { url: startupPage };
  const webContents = Object.assign(new EventEmitter(), { mainFrame, send: vi.fn() });
  const window = { webContents, isDestroyed: () => false } as unknown as BrowserWindow;
  const boot = installBootPage(window, startupPage);
  const [channel, state] = vi.mocked(ipcMain.handle).mock.lastCall!;
  expect(channel).toBe(bootChannels.state);
  const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
  return { boot, state, event, webContents, mainFrame };
};

it('replays steps sent before the startup page subscribed, with the current step last', () => {
  vi.spyOn(process, 'uptime').mockReturnValue(1.5);
  const f = bootFixture();
  f.mainFrame.url = 'about:blank';
  f.boot.phase({ id: 'probe' });
  f.boot.phase({ id: 'migration', detail: 'Fixture step', progress: 0.2 });
  f.boot.phase({ id: 'migration', detail: 'Fixture step', progress: 0.6 });
  // The packaged launcher's order: the migration result rides on both ready steps.
  f.boot.phase({ id: 'ready', detail: 'Fixture result' });
  f.boot.phase({ id: 'verify-update' });
  f.boot.phase({ id: 'ready', detail: 'Fixture result' });
  // Nothing is pushed to a document other than the startup page.
  expect(f.webContents.send).not.toHaveBeenCalled();
  f.mainFrame.url = startupPage;
  expect(f.state(f.event)).toEqual([
    { id: 'probe', elapsedMs: 1500 },
    { id: 'migration', detail: 'Fixture step', progress: 0.6, elapsedMs: 1500 },
    { id: 'verify-update', elapsedMs: 1500 },
    { id: 'ready', detail: 'Fixture result', elapsedMs: 1500 },
  ]);
  f.boot.fail('Fixture failure.');
  expect(f.webContents.send).toHaveBeenLastCalledWith(
    bootChannels.phase,
    expect.arrayContaining([expect.objectContaining({ id: 'ready', error: 'Fixture failure.' })]),
  );
});

it('answers only the main frame of the window while it shows the startup page', () => {
  const f = bootFixture();
  f.boot.phase({ id: 'probe' });
  expect(f.state({ ...f.event, sender: {} } as IpcMainInvokeEvent)).toBeNull();
  expect(
    f.state({ ...f.event, senderFrame: { url: startupPage } } as IpcMainInvokeEvent),
  ).toBeNull();
  f.mainFrame.url = 'http://127.0.0.1:4417/';
  expect(f.state(f.event)).toBeNull();
  f.mainFrame.url = `${startupPage}#fixture`;
  expect(f.state(f.event)).toHaveLength(1);
});

it('labels known steps and shows an unknown step by its own detail', () => {
  expect(phaseLabel({ id: 'board', elapsedMs: 0 })).toBe('Opening your board');
  expect(phaseStatus({ id: 'board', detail: 'Fixture', elapsedMs: 0 })).toBe(
    'Opening your board: Fixture',
  );
  expect(phaseLabel({ id: 'fixture-step', detail: 'Fixture step', elapsedMs: 0 })).toBe(
    'Fixture step',
  );
  expect(phaseLabel({ id: 'fixture-step', elapsedMs: 0 })).toBe('Preparing…');
  expect(phaseStatus({ id: 'migration', detail: 'Copying events', elapsedMs: 0 })).toBe(
    'Updating board storage: Copying events',
  );
  expect(phaseStatus({ id: 'failed', detail: 'Fixture refusal.', elapsedMs: 0 })).toBe(
    'Pitchcrew could not start: Fixture refusal.',
  );
  const phases = [
    { id: 'probe', elapsedMs: 0 },
    { id: 'spawn', elapsedMs: 0, error: 'Fixture.' },
  ];
  expect(phases.map((_, index) => phaseState(phases, index))).toEqual(['done', 'failed']);
});
