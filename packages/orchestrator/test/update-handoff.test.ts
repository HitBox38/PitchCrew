import { expect, it, vi } from 'vitest';
import {
  createUpdateHandoff,
  type UpdateHandoffDependencies,
} from '../src/background/update-handoff.ts';

const fixture = (overrides: Partial<UpdateHandoffDependencies> = {}) => {
  let running = true;
  let clock = 0;
  const deps: UpdateHandoffDependencies = {
    plan: { action: 'spawn' },
    matchesService: vi.fn(async () => true),
    stopService: vi.fn(async () => {
      running = false;
    }),
    startService: vi.fn(async () => {
      running = true;
    }),
    stopOwned: vi.fn(async () => {
      running = false;
    }),
    startOwned: vi.fn(async () => {
      running = true;
    }),
    answers: vi.fn(async () => running),
    ready: vi.fn(async () => running),
    // A clock that only sleeping advances.
    sleep: vi.fn(async (ms: number) => {
      clock += ms;
    }),
    now: () => clock,
    ...overrides,
  };
  return { deps, handoff: createUpdateHandoff(deps) };
};

it('stops an owned daemon, waits for shutdown, and can recover the previous runtime', async () => {
  const { deps, handoff } = fixture();
  await handoff.prepare();
  await handoff.recover();
  expect(deps.stopOwned).toHaveBeenCalledTimes(1);
  expect(deps.startOwned).toHaveBeenCalledTimes(1);
  expect(deps.stopService).not.toHaveBeenCalled();
});

it('stops and restores a matching service through its manager', async () => {
  const { deps, handoff } = fixture({ plan: { action: 'reuse', owner: 'service' } });
  await handoff.prepare();
  await handoff.recover();
  expect(deps.stopService).toHaveBeenCalledTimes(1);
  expect(deps.startService).toHaveBeenCalledTimes(1);
  expect(deps.stopOwned).not.toHaveBeenCalled();
});

it('recovers with an owned daemon when the service was disabled while its daemon ran, and keeps owning it', async () => {
  const { deps, handoff } = fixture({
    plan: { action: 'reuse', owner: 'service' },
    serviceEnabled: vi.fn(async () => false),
    externalService: vi.fn(async () => false),
  });
  await handoff.prepare();
  await handoff.recover();
  expect(deps.stopService).toHaveBeenCalledTimes(1);
  expect(deps.startService).not.toHaveBeenCalled();
  expect(deps.startOwned).toHaveBeenCalledTimes(1);

  // A retried update in the same session stops and restarts the launcher's daemon, not the service.
  vi.mocked(deps.matchesService).mockResolvedValue(false);
  expect(await handoff.available()).toBe(true);
  await handoff.prepare();
  await handoff.recover();
  expect(deps.stopOwned).toHaveBeenCalledTimes(1);
  expect(deps.stopService).toHaveBeenCalledTimes(1);
  expect(deps.startOwned).toHaveBeenCalledTimes(2);
  expect(deps.startService).not.toHaveBeenCalled();
});

it.each([
  { action: 'reuse', owner: 'other' },
  { action: 'reuse', owner: 'service' },
] as const)(
  'refuses to stop external daemons or services from another runtime (%j)',
  async (plan) => {
    const { deps, handoff } = fixture({ plan, matchesService: vi.fn(async () => false) });
    expect(await handoff.available()).toBe(false);
    await expect(handoff.prepare()).rejects.toThrow('separately running');
    await handoff.recover();
    expect(deps.stopOwned).not.toHaveBeenCalled();
    expect(deps.stopService).not.toHaveBeenCalled();
    expect(deps.startOwned).not.toHaveBeenCalled();
    expect(deps.startService).not.toHaveBeenCalled();
  },
);

it('rechecks service ownership at installation time', async () => {
  const matchesService = vi.fn(async () => true);
  const { handoff, deps } = fixture({ plan: { action: 'start-service' }, matchesService });
  expect(await handoff.available()).toBe(true);
  matchesService.mockResolvedValue(false);
  await expect(handoff.prepare()).rejects.toThrow('separately running');
  expect(deps.stopService).not.toHaveBeenCalled();
});

it('recovers only once the restarted daemon is ready, not when it first answers', async () => {
  let checks = 0;
  const ready = vi.fn(async () => ++checks > 3);
  const { handoff, deps } = fixture({ ready });
  await handoff.prepare();
  await handoff.recover();
  expect(ready).toHaveBeenCalledTimes(4);
  ready.mockResolvedValue(false);
  await handoff.prepare();
  const before = deps.now!();
  await expect(handoff.recover()).rejects.toThrow('could not restart');
  // The failure must reach the desktop, which waits 65 seconds for this answer, build check after.
  expect(deps.now!() - before).toBeLessThanOrEqual(45_000);
});

it('counts a slow daemon start against the same recovery deadline', async () => {
  const { handoff, deps } = fixture({ ready: vi.fn(async () => false) });
  deps.startOwned = vi.fn(async () => deps.sleep(40_000));
  await handoff.prepare();
  const before = deps.now!();
  await expect(handoff.recover()).rejects.toThrow('could not restart');
  expect(deps.now!() - before).toBeLessThanOrEqual(45_000);
});

it('fails closed when a daemon still answers after the shutdown deadline', async () => {
  const { handoff, deps } = fixture({ answers: vi.fn(async () => true) });
  await expect(handoff.prepare()).rejects.toThrow('did not stop');
  expect(deps.sleep).toHaveBeenCalledTimes(120);
  await handoff.recover();
  expect(deps.startOwned).toHaveBeenCalledTimes(1);
});

it('does not stop an owned daemon while a service from another checkout could restart behind it', async () => {
  const { handoff, deps } = fixture({ externalService: async () => true });
  expect(await handoff.available()).toBe(false);
  await expect(handoff.prepare()).rejects.toThrow('separately running');
  expect(deps.stopOwned).not.toHaveBeenCalled();
});
