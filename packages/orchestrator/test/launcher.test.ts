import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  planDaemon,
  prepareDaemon,
  stopsOnExit,
  type DaemonHealth,
  type LauncherDeps,
} from '../src/background/launcher.ts';

const settings = { directory: 'C:\\Users\\Fixture User\\.pitchcrew', port: 4417 };
const installed = { installed: true, directory: 'c:\\users\\fixture user\\.pitchcrew', port: 4417 };
const ready: DaemonHealth = { app: 'pitchcrew', service: false, ready: true };
const booting = (id: string, progress?: number): DaemonHealth => ({
  app: 'pitchcrew',
  service: false,
  ready: false,
  phase: { id, ...(progress === undefined ? {} : { progress }) },
});

/** A launcher with a fake monotonic clock that only sleeping advances. */
const deps = (
  overrides: Partial<LauncherDeps>,
  answers: (DaemonHealth | null)[] | (() => DaemonHealth | null),
): LauncherDeps & { clock: { now: number } } => {
  const clock = { now: 0 };
  const health = vi.fn(async () =>
    typeof answers === 'function' ? answers() : answers.length > 1 ? answers.shift()! : answers[0],
  );
  return {
    clock,
    settings,
    platform: 'windows',
    health,
    serviceStatus: async () => installed,
    startService: vi.fn(async () => {}),
    spawnDaemon: vi.fn(() => ({ kill: vi.fn() })),
    sleep: async (ms) => {
      clock.now += ms;
    },
    now: () => clock.now,
    log: () => {},
    onPhase: vi.fn(),
    ...overrides,
  };
};

describe('desktop launcher ownership', () => {
  it('reuses running daemons, starts a matching service and only owns what it spawns', () => {
    const service: DaemonHealth = { app: 'pitchcrew', service: true };
    const other: DaemonHealth = { app: 'pitchcrew', service: false };
    const cases = [
      [
        planDaemon(service, null, settings, 'windows'),
        { action: 'reuse', owner: 'service' },
        false,
      ],
      [
        planDaemon(other, installed, settings, 'windows'),
        { action: 'reuse', owner: 'other' },
        false,
      ],
      [
        planDaemon(booting('board'), installed, settings, 'windows'),
        { action: 'reuse', owner: 'other' },
        false,
      ],
      [planDaemon(null, installed, settings, 'windows'), { action: 'start-service' }, false],
      [
        planDaemon(null, { ...installed, port: 4418 }, settings, 'windows'),
        { action: 'spawn' },
        true,
      ],
      [planDaemon(null, installed, settings, 'linux'), { action: 'spawn' }, true],
      [
        planDaemon(null, { ...installed, installed: false }, settings, 'windows'),
        { action: 'spawn' },
        true,
      ],
      [planDaemon(null, null, settings, null), { action: 'spawn' }, true],
    ] as const;
    for (const [plan, expected, owned] of cases) {
      expect(plan).toEqual(expected);
      expect(stopsOnExit(plan)).toBe(owned);
    }
  });

  it('never spawns or stops a daemon when the service owns it', async () => {
    const running = deps({}, [{ app: 'pitchcrew', service: true }]);
    const reused = await prepareDaemon(running);
    expect(reused).toEqual({ plan: { action: 'reuse', owner: 'service' }, child: null });
    expect(running.startService).not.toHaveBeenCalled();
    expect(running.spawnDaemon).not.toHaveBeenCalled();

    const stopped = deps({}, [null, null, { app: 'pitchcrew', service: true }]);
    const started = await prepareDaemon(stopped);
    expect(started).toEqual({ plan: { action: 'start-service' }, child: null });
    expect(stopsOnExit(started.plan)).toBe(false);
    expect(stopped.startService).toHaveBeenCalledOnce();
    expect(stopped.spawnDaemon).not.toHaveBeenCalled();
  });

  it('reports a service that does not start within the first-answer budget instead of spawning', async () => {
    const broken = deps({}, [null]);
    await expect(prepareDaemon(broken)).rejects.toThrow('bun run service logs');
    expect(broken.spawnDaemon).not.toHaveBeenCalled();
    expect(broken.clock.now).toBe(120_000);
  });

  it('spawns its own daemon without a matching service and stops it if it never answers', async () => {
    const kill = vi.fn();
    const spawned = deps({ serviceStatus: async () => null, spawnDaemon: () => ({ kill }) }, [
      null,
      ready,
    ]);
    const result = await prepareDaemon(spawned);
    expect(result.plan).toEqual({ action: 'spawn' });
    expect(stopsOnExit(result.plan)).toBe(true);
    expect(result.child).toEqual({ kill });
    const failing = deps(
      {
        serviceStatus: async () => Promise.reject(new Error('schtasks failed')),
        spawnDaemon: () => ({ kill }),
      },
      [null],
    );
    await expect(prepareDaemon(failing)).rejects.toThrow('did not become ready');
    expect(kill).toHaveBeenCalledOnce();
    expect(failing.clock.now).toBe(120_000);
  });
});

describe('desktop launcher boot phases', () => {
  it('waits for ready and forwards launcher and daemon phases only when they change', async () => {
    const launcher = deps({ serviceStatus: async () => null }, [
      null,
      null,
      booting('loading'),
      booting('board'),
      booting('board'),
      booting('migration', 0.25),
      booting('migration', 0.25),
      booting('migration', 0.5),
      ready,
    ]);
    await prepareDaemon(launcher);
    expect(vi.mocked(launcher.onPhase!).mock.calls.map(([phase]) => phase)).toEqual([
      { id: 'probe' },
      { id: 'spawn' },
      { id: 'loading' },
      { id: 'board' },
      { id: 'migration', progress: 0.25 },
      { id: 'migration', progress: 0.5 },
    ]);
  });

  it('reuses a booting daemon, never spawns a second one and waits until it is ready', async () => {
    const launcher = deps({}, [booting('recovery'), booting('routes'), ready]);
    expect(await prepareDaemon(launcher)).toEqual({
      plan: { action: 'reuse', owner: 'other' },
      child: null,
    });
    expect(launcher.spawnDaemon).not.toHaveBeenCalled();
    expect(launcher.startService).not.toHaveBeenCalled();
    expect(launcher.health).toHaveBeenCalledTimes(3);
  });

  it('treats a health answer without the ready field (an older daemon) as ready', async () => {
    const launcher = deps({}, [{ app: 'pitchcrew', service: false }]);
    await prepareDaemon(launcher);
    expect(launcher.health).toHaveBeenCalledOnce();
  });

  it('keeps waiting while a slow phase advances and fails one budget after its last advance', async () => {
    // Progress rises every 100 s, far past one budget in total, then stops at 500 s.
    const advancing: ReturnType<typeof deps> = deps({ serviceStatus: async () => null }, () =>
      advancing.clock.now
        ? booting('migration', Math.min(Math.floor(advancing.clock.now / 100_000), 5) / 10)
        : null,
    );
    await expect(prepareDaemon(advancing)).rejects.toThrow('did not become ready');
    expect(advancing.clock.now).toBe(620_000);
  });

  it('does not reset the deadline for a probe that gets no answer', async () => {
    let calls = 0;
    // Answers once, then only every other probe fails to answer; the phase never advances.
    const stuck = deps({}, () => (++calls % 2 ? booting('board') : null));
    await expect(prepareDaemon(stuck)).rejects.toThrow('running daemon did not become ready');
    expect(stuck.clock.now).toBe(120_000);
  });

  it('bounds each sleep and probe by the remaining budget and never runs past it', async () => {
    let calls = 0;
    const timeouts: { timeout: number; remaining: number }[] = [];
    // Every probe after the first takes 150 ms and the phase never advances.
    const slow: ReturnType<typeof deps> = deps({}, []);
    slow.health = vi.fn(async (timeout?: number) => {
      if (++calls > 1) {
        timeouts.push({ timeout: timeout ?? Infinity, remaining: 120_000 - slow.clock.now });
        slow.clock.now += Math.min(150, timeout ?? 150);
      }
      return booting('board');
    });
    await expect(prepareDaemon(slow)).rejects.toThrow('running daemon did not become ready');
    expect(slow.clock.now).toBe(120_000);
    for (const { timeout, remaining } of timeouts) expect(timeout).toBeLessThanOrEqual(remaining);
  });

  it('does not accept an answer that arrives after the deadline', async () => {
    // A probe that starts just before the deadline and answers ready just after it.
    const late: ReturnType<typeof deps> = deps({}, []);
    late.health = vi.fn(async () => {
      if (late.clock.now < 119_500) return booting('board');
      late.clock.now += 1000;
      return ready;
    });
    await expect(prepareDaemon(late)).rejects.toThrow('running daemon did not become ready');
  });

  it('fails at once with the exit code when the spawned daemon exits', async () => {
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    const launcher = deps(
      {
        serviceStatus: async () => null,
        spawnDaemon: vi.fn(() => child),
        sleep: () => new Promise(() => {}),
      },
      [null],
    );
    const result = prepareDaemon(launcher);
    await vi.waitFor(() => expect(launcher.spawnDaemon).toHaveBeenCalled());
    child.emit('exit', 1);
    await expect(result).rejects.toThrow('The local daemon exited (1).');
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('fails with the detail of a failed boot phase on the spawned and service paths', async () => {
    const failed: DaemonHealth = {
      ...booting('failed'),
      phase: { id: 'failed', detail: 'Fixture board refusal. Files: fixture.db.' },
    };
    const kill = vi.fn();
    const spawned = deps({ serviceStatus: async () => null, spawnDaemon: () => ({ kill }) }, [
      null,
      booting('migration', 0.5),
      failed,
    ]);
    await expect(prepareDaemon(spawned)).rejects.toThrow(
      'Fixture board refusal. Files: fixture.db.',
    );
    expect(kill).toHaveBeenCalledOnce();
    const service = deps({}, [null, null, failed]);
    await expect(prepareDaemon(service)).rejects.toThrow('Fixture board refusal.');
    const reused = deps({}, [booting('board'), failed]);
    await expect(prepareDaemon(reused)).rejects.toThrow('Fixture board refusal.');
  });
});
