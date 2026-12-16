import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';

const launcher = vi.hoisted(() => ({ child: undefined as unknown as EventEmitter }));
vi.mock('node:child_process', () => ({
  fork: vi.fn(() => {
    launcher.child = Object.assign(new EventEmitter(), { connected: true, send: vi.fn() });
    return launcher.child;
  }),
}));
afterEach(() => vi.resetModules());

it('forwards launcher phases, ignores malformed messages and resolves with the first URL', async () => {
  const { startPackagedDaemon, ownsPackagedDaemon } = await import('../src/packaged.ts');
  const phases: unknown[] = [];
  const started = startPackagedDaemon('/fixture/resources', (phase) => phases.push(phase));
  for (const message of [
    null,
    'fixture',
    { type: 'phase', id: 'probe', elapsedMs: 10 },
    { type: 'phase', id: '' },
    { type: 'phase', id: 'board', progress: 2 },
    { type: 'phase', id: 'board', detail: 7 },
    { type: 'phase', id: 'x'.repeat(65) },
    { type: 'phase', id: 'migration', detail: 'Fixture step', progress: 0.5 },
    { url: 42 },
    { url: 'http://127.0.0.1:14420', ownsDaemon: true },
    { type: 'phase', id: 'late' },
  ])
    launcher.child.emit('message', message);
  await expect(started).resolves.toBe('http://127.0.0.1:14420');
  expect(phases).toEqual([
    { id: 'probe' },
    { id: 'migration', detail: 'Fixture step', progress: 0.5 },
  ]);
  expect(ownsPackagedDaemon()).toBe(true);
});

it('fails when the launcher exits before answering', async () => {
  const { startPackagedDaemon } = await import('../src/packaged.ts');
  const started = startPackagedDaemon('/fixture/resources');
  launcher.child.emit('message', { type: 'phase', id: 'spawn' });
  launcher.child.emit('exit', 1);
  await expect(started).rejects.toThrow('Local daemon launcher exited (1).');
});

it("fails with the launcher's own reason when it reports one before exiting", async () => {
  const { startPackagedDaemon, ownsPackagedDaemon } = await import('../src/packaged.ts');
  const started = startPackagedDaemon('/fixture/resources');
  for (const message of [
    { type: 'failed' },
    { type: 'failed', message: '   ' },
    { type: 'failed', message: 'x'.repeat(501) },
    { type: 'failed', message: ' schtasks /Run failed: the fixture task is disabled. ' },
  ])
    launcher.child.emit('message', message);
  // Nothing after the failure is read.
  launcher.child.emit('message', { url: 'http://127.0.0.1:14420', ownsDaemon: true });
  launcher.child.emit('exit', 1);
  await expect(started).rejects.toThrow(/^schtasks \/Run failed: the fixture task is disabled\.$/);
  expect(ownsPackagedDaemon()).toBe(false);
  expect(launcher.child.listenerCount('message')).toBe(0);
});

it('takes daemon ownership from an update reply, when recovery moved it to the launcher', async () => {
  const { startPackagedDaemon, ownsPackagedDaemon, requestDaemonUpdate } =
    await import('../src/packaged.ts');
  const started = startPackagedDaemon('/fixture/resources');
  launcher.child.emit('message', { url: 'http://127.0.0.1:14420', ownsDaemon: false });
  await started;
  expect(ownsPackagedDaemon()).toBe(false);
  const recovered = requestDaemonUpdate('recover-update');
  launcher.child.emit('message', { request: 1, ok: true, ownsDaemon: true });
  await recovered;
  expect(ownsPackagedDaemon()).toBe(true);
});
