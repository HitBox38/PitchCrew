import { baseRoutines, currentEventVersion } from '@pitchcrew/core';
import {
  jobPostingCheckProgress,
  jobPostingCheckRoutine,
  originalJobPostingCheckContent,
} from '@pitchcrew/core/base-routines';
import { RuntimeTimeoutError } from '@pitchcrew/core/run-limits';
import { adapters } from '@pitchcrew/adapters';
import {
  activityLimits,
  defaultCapabilities,
  type ChatMessage,
  type Role,
  type Routine,
  type RoutineInput,
  type Run,
  type Snapshot,
} from '@pitchcrew/core';
import { afterEach, expect, it, vi } from 'vitest';
import { createDaemon } from '../src/server.ts';
import { nextOccurrence, parseRoutine } from '../src/crew/routines/schedule.ts';
import { cleanup, finish, resources, setup, waitForSnapshot } from './helpers/daemon.ts';
import Database from 'better-sqlite3';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCrewContext } from '../src/crew/context.ts';
import { schedulerCheck, startScheduler, tickRoutines } from '../src/crew/routines/scheduler.ts';

afterEach(cleanup);

const gateContexts: { directory: string; context: ReturnType<typeof createCrewContext> }[] = [];
afterEach(async () => {
  for (const { directory, context } of gateContexts.splice(0)) {
    context.closing = true;
    context.board.close();
    await rm(directory, { recursive: true, force: true });
  }
});
const demoRuntime = (available: boolean) =>
  [
    {
      id: 'demo',
      available,
      version: 'fixture',
      detail: '',
      models: [],
      modelSource: 'none',
      modelDetail: '',
    },
  ] as ReturnType<typeof createCrewContext>['runtimes'];
/** A crew context whose scheduler passes are counted; nothing can launch or authenticate. */
const gateFixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-scheduler-gate-'));
  await mkdir(join(directory, 'profile'));
  const context = createCrewContext(directory, 'http://127.0.0.1:15040', '/fictional/mcp.ts', true);
  gateContexts.push({ directory, context });
  context.runtimes = demoRuntime(true);
  const launches = vi.fn(async () => ({ id: 'fixture-run' }) as Run);
  context.startChatRun = launches as unknown as typeof context.startChatRun;
  context.runtimeMaintenance.authenticate = async () =>
    ({ status: 'ready' }) as unknown as Awaited<
      ReturnType<typeof context.runtimeMaintenance.authenticate>
    >;
  const passes = vi.spyOn(context.runtimeMaintenance, 'pruneLimits');
  // A replaced `recover` must still report recovery done, or every check would run a pass.
  const recovered = () => {
    (context.runtimeMaintenance as unknown as { recovered: boolean }).recovered = true;
  };
  const start = Date.parse('2030-01-01T09:00:00Z');
  const check = (seconds: number) => schedulerCheck(context, new Date(start + seconds * 1000));
  return { context, directory, passes, launches, start, check, recovered };
};
const routineAt = (
  context: ReturnType<typeof createCrewContext>,
  nextRunAt: number,
  patch: Partial<Routine> = {},
) =>
  context.board.record(
    'routine',
    {
      ...input,
      id: crypto.randomUUID(),
      createdBy: 'user',
      updatedBy: 'user',
      createdAt: '2030-01-01T00:00:00.000Z',
      updatedAt: '2030-01-01T00:00:00.000Z',
      deletedAt: null,
      runCount: 0,
      nextRunAt: new Date(nextRunAt).toISOString(),
      lastRunId: null,
      lastScheduledAt: null,
      error: '',
      ...patch,
    } satisfies Routine,
    'user',
    'Fictional routine',
  ).data as Routine;
const eventCount = (context: ReturnType<typeof createCrewContext>) =>
  (context.board.db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n;

it('runs a pass on the first check, then only after a pass wrote something', async () => {
  const { context, passes, check, start } = await gateFixture();
  await check(0);
  expect(passes).toHaveBeenCalledTimes(1);
  const events = eventCount(context);
  await check(1);
  await check(2);
  expect(passes).toHaveBeenCalledTimes(1);
  expect(eventCount(context)).toBe(events);
  // A due routine whose end has passed is closed by the next pass: that pass writes.
  routineAt(context, start, { endsAt: new Date(start + 1000).toISOString() });
  await check(3);
  expect(passes).toHaveBeenCalledTimes(2);
  const written = eventCount(context);
  expect(written).toBeGreaterThan(events + 1);
  await check(4);
  expect(passes).toHaveBeenCalledTimes(3);
  expect(eventCount(context)).toBe(written);
  await check(5);
  await check(6);
  expect(passes).toHaveBeenCalledTimes(3);
});

it('runs a pass on arming that dispatches an overdue routine, then checks every second', async () => {
  const { context, passes, launches } = await gateFixture();
  routineAt(context, Date.now() - 60_000);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    startScheduler(context);
    await vi.waitFor(() => expect(launches).toHaveBeenCalledTimes(1));
    expect(passes).toHaveBeenCalledTimes(1);
    // The dispatch wrote to the board, so the next interval check runs another pass.
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(passes).toHaveBeenCalledTimes(2));
  } finally {
    clearInterval(context.schedulerTimer);
    context.schedulerTimer = undefined;
    vi.useRealTimers();
  }
});

it('wakes for every input change that can admit queued work', async () => {
  const { context, directory, passes, check } = await gateFixture();
  let seconds = 0;
  const expectPassAfter = async (name: string, change: () => unknown) => {
    await check(++seconds);
    const before = passes.mock.calls.length;
    await check(++seconds);
    expect(passes.mock.calls.length, `${name}: quiet`).toBe(before);
    await change();
    await check(++seconds);
    expect(passes.mock.calls.length, name).toBe(before + 1);
  };
  await check(0);
  await expectPassAfter('board write', () =>
    context.board.record('queue_settings', { id: 'workspace', concurrency: 3 }, 'user', 'Fixture'),
  );
  await expectPassAfter('second connection', () => {
    const other = new Database(join(directory, 'pitchcrew.db'));
    other
      .prepare(
        "UPDATE entities SET json = json_set(json,'$.description','Fictional') WHERE kind = 'role'",
      )
      .run();
    other.close();
  });
  context.controllers.set('fixture-run', new AbortController());
  await expectPassAfter('controller removal', () => context.controllers.delete('fixture-run'));
  await expectPassAfter('runtime off', () => {
    context.runtimes = demoRuntime(false);
  });
  await expectPassAfter('runtime on', () => {
    context.runtimes = demoRuntime(true);
  });
  await expectPassAfter('configuring', () => context.configuring.add('scout'));
  await expectPassAfter('configured', () => context.configuring.delete('scout'));
  context.profileWriting = true;
  await expectPassAfter('profile saved', () => {
    context.profileWriting = false;
  });
  await expectPassAfter('profile note', () =>
    writeFile(join(directory, 'profile', 'note.md'), 'Fictional note'),
  );
  const resetAt = Date.now() + 150;
  context.runtimeMaintenance.holdLimit({
    runtime: 'demo',
    detail: 'Fictional limit',
    resetAt: new Date(resetAt).toISOString(),
  } as Parameters<typeof context.runtimeMaintenance.holdLimit>[0]);
  await expectPassAfter(
    'usage limit expired',
    () => new Promise((resolve) => setTimeout(resolve, resetAt - Date.now() + 20)),
  );
});

const authenticationTtl = 5 * 60_000;
/** Drives the maintenance clock and caches a missing sign-in for a role that ends at `endsAt`. */
const holdUntil = (context: ReturnType<typeof createCrewContext>, role: Role, endsAt: number) => {
  const maintenance = context.runtimeMaintenance as unknown as {
    authentication: Map<string, { config: object; result: object }>;
    key: (config: Role) => string;
  };
  maintenance.authentication.set(maintenance.key(role), {
    config: { runtime: role.runtime, model: role.model },
    result: { status: 'missing', checkedAt: new Date(endsAt - authenticationTtl).toISOString() },
  });
};

it('wakes when an authentication hold expires, without any other change', async () => {
  const { context, passes, check, start } = await gateFixture();
  let clock = start;
  context.runtimeMaintenance.host.now = () => clock;
  holdUntil(context, context.board.get<Role>('role', 'scout'), start + 30_000);
  await check(0);
  expect(passes).toHaveBeenCalledTimes(1);
  clock = start + 29_000;
  await check(29);
  expect(passes).toHaveBeenCalledTimes(1);
  clock = start + 30_000;
  await check(30);
  expect(passes).toHaveBeenCalledTimes(2);
});

it('wakes after an authentication hold that expired during the pass that saw it', async () => {
  const { context, check, launches, start } = await gateFixture();
  let clock = start;
  context.runtimeMaintenance.host.now = () => clock;
  holdUntil(context, context.board.get<Role>('role', 'scout'), start + 500);
  routineAt(context, start - 1000);
  // The pass skips the held routine, then works on past the hold's end before it returns.
  const held = context.runtimeMaintenance.held;
  context.runtimeMaintenance.held = (config) => {
    const result = held(config);
    clock = start + 1000;
    return result;
  };
  await check(0);
  expect(launches).not.toHaveBeenCalled();
  context.runtimeMaintenance.held = held;
  await check(1);
  expect(launches).toHaveBeenCalledTimes(1);
});

it('runs every second while an interrupted runtime update recovers, and when the revision fails', async () => {
  const { context, passes, check } = await gateFixture();
  let installerRunning = true;
  const maintenance = context.runtimeMaintenance as unknown as { recovered: boolean };
  context.runtimeMaintenance.recover = async () => {
    maintenance.recovered = !installerRunning;
  };
  await check(0);
  await check(1);
  await check(2);
  expect(passes).toHaveBeenCalledTimes(3);
  installerRunning = false;
  await check(3);
  await check(4);
  await check(5);
  expect(passes).toHaveBeenCalledTimes(4);
  vi.spyOn(context.connectors, 'status').mockImplementation(() => {
    throw new Error('Fictional status failure');
  });
  await check(6);
  await check(7);
  expect(passes).toHaveBeenCalledTimes(6);
});

it('wakes for routine deadlines, including one crossed during a long pass and short end windows', async () => {
  const { context, passes, check, launches, start, recovered } = await gateFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  routineAt(context, start + 500);
  routineAt(context, start + 10_000, { endsAt: new Date(start + 40_000).toISOString() });
  context.runtimeMaintenance.recover = () => held.then(recovered);
  const pass = check(0);
  // The first routine comes due while the pass started at 0 s waits for recovery.
  release();
  await pass;
  expect(launches).not.toHaveBeenCalled();
  await check(1);
  expect(launches).toHaveBeenCalledTimes(1);
  await check(2);
  const quiet = passes.mock.calls.length;
  for (let second = 3; second < 10; second++) await check(second);
  expect(passes.mock.calls.length).toBe(quiet);
  expect(launches).toHaveBeenCalledTimes(1);
  await check(10);
  expect(launches).toHaveBeenCalledTimes(2);
  expect(passes.mock.calls.length).toBe(quiet + 1);
});

it('retries a postponed due routine at the safety interval, not every second', async () => {
  const { context, passes, check, launches, start } = await gateFixture();
  routineAt(context, start - 1000);
  context.runtimes = demoRuntime(false);
  await check(0);
  await check(1);
  const settled = passes.mock.calls.length;
  for (let second = 2; second < 60; second++) await check(second);
  expect(passes.mock.calls.length).toBe(settled);
  expect(launches).not.toHaveBeenCalled();
  await check(61);
  expect(passes.mock.calls.length).toBe(settled + 1);
});

it('closes a postponed due routine when its window ends, before the safety pass', async () => {
  const { context, passes, check, start } = await gateFixture();
  const routine = routineAt(context, start - 1000, {
    endsAt: new Date(start + 5000).toISOString(),
  });
  context.runtimes = demoRuntime(false);
  await check(0);
  await check(1);
  const settled = passes.mock.calls.length;
  // A routine closes once its end is in the past (`endsAt < now`), so 5 s is still inside it.
  for (let second = 2; second <= 5; second++) await check(second);
  expect(passes.mock.calls.length).toBe(settled);
  expect(context.board.get<Routine>('routine', routine.id).nextRunAt).not.toBeNull();
  await check(6);
  expect(passes.mock.calls.length).toBe(settled + 1);
  expect(context.board.get<Routine>('routine', routine.id).nextRunAt).toBeNull();
});

it('records nothing when a timer fires during a direct pass, which always runs', async () => {
  const { context, passes, check, start, recovered } = await gateFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  }).then(recovered);
  context.runtimeMaintenance.recover = () => held;
  const direct = tickRoutines(context, new Date(start));
  await check(0);
  expect(passes).toHaveBeenCalledTimes(1);
  release();
  expect(await direct).toBe(true);
  // The direct pass recorded nothing, so the timer still owes its first pass.
  await check(1);
  expect(passes).toHaveBeenCalledTimes(2);
  await check(2);
  expect(passes).toHaveBeenCalledTimes(2);
  expect(await tickRoutines(context, new Date(start))).toBe(true);
  expect(passes).toHaveBeenCalledTimes(3);
});
const input: RoutineInput = {
  name: 'Fictional check-in',
  roleId: 'scout',
  content: 'Review fictional applications.',
  cardId: null,
  startAt: '2030-01-01T09:00:00Z',
  timezone: 'UTC',
  cron: null,
  intervalMinutes: null,
  maxRuns: null,
  endsAt: null,
  enabled: true,
};
const at = (time: string) => new Date(`2030-01-01T${time}:00Z`);
const stored = (daemon: Awaited<ReturnType<typeof createDaemon>>, id: string) =>
  daemon.service.board.get<Routine>('routine', id);

it('validates deterministic cron, timezone, repeat bounds and calendar daylight-saving times', () => {
  expect(() => parseRoutine({ ...input, timezone: 'Missing/Zone' })).toThrow('timezone');
  expect(() => parseRoutine({ ...input, intervalMinutes: 0 })).toThrow();
  expect(() => parseRoutine({ ...input, intervalMinutes: 5, cron: '* * * * *' })).toThrow();
  expect(() => parseRoutine({ ...input, cron: '* * * * * *' })).toThrow('five-field');
  expect(() => parseRoutine({ ...input, cron: 'H * * * *' })).toThrow('deterministic');
  expect(() => parseRoutine({ ...input, cron: '0 99 * * *' })).toThrow();
  expect(() => parseRoutine({ ...input, endsAt: '2029-01-01T00:00:00Z' })).toThrow();
  const calendar = parseRoutine({
    ...input,
    startAt: '2030-03-09T14:00:00Z',
    timezone: 'America/New_York',
    cron: '0 9 * * *',
  });
  expect(nextOccurrence(calendar)).toBe('2030-03-09T14:00:00.000Z');
  expect(nextOccurrence(calendar, calendar.startAt)).toBe('2030-03-10T13:00:00.000Z');
  const monthly = parseRoutine({ ...input, startAt: '2030-01-31T09:00:00Z', cron: '0 9 31 * *' });
  expect(nextOccurrence(monthly, monthly.startAt)).toBe('2030-03-31T09:00:00.000Z');
});

it('launches a one-time action exactly once with saved chat, scoped tools and current role settings', async () => {
  const chat = vi
    .spyOn(adapters.demo, 'chat')
    .mockResolvedValue({ reply: 'Fictional check complete.' });
  const { daemon, request } = await setup();
  const { result: routine } = await request<Routine>('/routines', 'POST', input);
  expect(routine.nextRunAt).toBe('2030-01-01T09:00:00.000Z');
  await daemon.service.tickRoutines(at('08:59'));
  expect(chat).not.toHaveBeenCalled();
  const role = daemon.service.board.get<Role>('role', 'scout');
  await daemon.service.configureRole('scout', {
    ...role,
    model: 'fictional-model',
    instructions: 'Updated fictional instructions.',
  });
  await daemon.service.tickRoutines(at('09:00'));
  const dispatched = stored(daemon, routine.id);
  expect(dispatched).toMatchObject({ runCount: 1, nextRunAt: null });
  const snapshot = await finish(request, dispatched.lastRunId!);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(chat.mock.calls[0][0]).toMatchObject({
    request: input.content,
    role: { model: 'fictional-model', instructions: 'Updated fictional instructions.' },
  });
  expect(snapshot.runs[0]).toMatchObject({
    routineId: routine.id,
    scheduledFor: routine.nextRunAt,
    mode: 'chat',
    status: 'completed',
  });
  expect(snapshot.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: 'system',
        content: expect.stringContaining('Scheduled action'),
      }),
      expect.objectContaining({ from: 'scout', to: 'user', content: 'Fictional check complete.' }),
    ]),
  );
  expect(snapshot.approvals).toEqual([]);
  expect(snapshot.computerApprovals).toEqual([]);
  await daemon.service.tickRoutines(at('10:00'));
  expect(chat).toHaveBeenCalledTimes(1);
  await request(`/routines/${routine.id}`, 'PUT', {
    ...input,
    name: 'Renamed completed action',
    startAt: '2030-01-01T11:00:00+02:00',
  });
  await daemon.service.tickRoutines(at('10:01'));
  expect(chat).toHaveBeenCalledTimes(1);
  daemon.service.board.rebuild();
  expect(stored(daemon, routine.id).runCount).toBe(1);
  expect(
    daemon.service.board
      .events()
      .filter((event) => event.kind === 'routine')
      .every((event) => event.version === currentEventVersion),
  ).toBe(true);
});

it('explains how to unblock a job-free Submitter routine', async () => {
  const { daemon } = await setup();
  const { service } = daemon;
  const routine = service.saveRoutine({ ...input, roleId: 'submitter' });

  await service.tickRoutines(at('09:00'));
  expect(stored(daemon, routine.id)).toMatchObject({
    error: 'Attach a job before handing work to Submitter.',
    runCount: 0,
    nextRunAt: routine.nextRunAt,
  });
  expect(service.board.list('run')).toEqual([]);
  const events = service.board.events();
  await service.tickRoutines(at('09:01'));
  expect(service.board.events()).toEqual(events);
});

it('automatically dispatches a due action while the daemon is listening', async () => {
  vi.spyOn(adapters.demo, 'chat').mockResolvedValue({ reply: 'Automatic fictional check.' });
  const { request } = await setup();
  const { result: routine } = await request<Routine>('/routines', 'POST', {
    ...input,
    startAt: new Date(Date.now() - 1000).toISOString(),
  });
  const snapshot = await waitForSnapshot(
    request,
    (snapshot) =>
      snapshot.routines.some(
        (candidate) => candidate.id === routine.id && candidate.runCount === 1,
      ) && snapshot.runs.some((run) => run.routineId === routine.id && run.status === 'completed'),
  );
  expect(snapshot.runs.filter((run) => run.routineId === routine.id)).toHaveLength(1);
});

it('coalesces missed intervals, bounds total dispatches, and does not overlap busy roles', async () => {
  let complete!: (result: { reply: string }) => void;
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const { daemon, request } = await setup();
  const routine = daemon.service.saveRoutine({ ...input, intervalMinutes: 5, maxRuns: 2 });
  await Promise.all([
    daemon.service.tickRoutines(at('09:23')),
    daemon.service.tickRoutines(at('09:23')),
  ]);
  expect(stored(daemon, routine.id)).toMatchObject({
    runCount: 1,
    nextRunAt: '2030-01-01T09:25:00.000Z',
  });
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
  await daemon.service.tickRoutines(at('09:30'));
  expect(chat).toHaveBeenCalledTimes(1);
  complete({ reply: 'First fictional check.' });
  await finish(request, stored(daemon, routine.id).lastRunId!);
  chat.mockResolvedValue({ reply: 'Second fictional check.' });
  await daemon.service.tickRoutines(at('09:31'));
  await finish(request, stored(daemon, routine.id).lastRunId!);
  expect(stored(daemon, routine.id)).toMatchObject({ runCount: 2, nextRunAt: null });
  await daemon.service.tickRoutines(at('10:00'));
  expect(chat).toHaveBeenCalledTimes(2);
});

it('pauses, resumes, expires duration limits and deletes without resurrecting replayed routines', async () => {
  const chat = vi.spyOn(adapters.demo, 'chat').mockResolvedValue({ reply: 'Fictional reply.' });
  const { daemon, request } = await setup();
  const paused = daemon.service.saveRoutine({ ...input, enabled: false });
  const expired = daemon.service.saveRoutine({
    ...input,
    name: 'Expired',
    intervalMinutes: 5,
    endsAt: '2030-01-01T09:10:00Z',
  });
  const removed = daemon.service.saveRoutine({ ...input, name: 'Removed' });
  await request(`/routines/${removed.id}`, 'DELETE');
  await daemon.service.tickRoutines(at('09:15'));
  expect(chat).not.toHaveBeenCalled();
  expect(stored(daemon, expired.id).nextRunAt).toBeNull();
  const { result: snapshot } = await request<Snapshot>('/snapshot');
  expect(snapshot.routines.map((routine) => routine.id)).not.toContain(removed.id);
  const { response } = await request(`/routines/${removed.id}`, 'PUT', input);
  expect(response.status).toBe(400);
  await request(`/routines/${paused.id}`, 'PUT', input);
  await daemon.service.tickRoutines(at('09:20'));
  await finish(request, stored(daemon, paused.id).lastRunId!);
  daemon.service.board.rebuild();
  expect(stored(daemon, removed.id).deletedAt).not.toBeNull();
  expect(chat).toHaveBeenCalledTimes(1);
});

it('uses run-scoped chat tools for self and cross-agent CRUD and rechecks revoked capabilities', async () => {
  const { daemon, request } = await setup();
  // A board-backed capability fixture keeps the test independent of inference.
  const run: Run = {
    id: 'routine-fixture',
    roleId: 'scout',
    runtime: 'demo',
    cardId: null,
    status: 'running',
    message: 'Fixture',
    startedAt: '',
    finishedAt: null,
  };
  daemon.service.board.record('run', run, 'system', 'Fixture');
  daemon.service.capabilities.set('routine-token', {
    runId: run.id,
    roleId: 'scout',
    cardId: null,
  });
  const call = (action: string, data: Record<string, unknown> = {}) =>
    daemon.service.agentCall('routine-token', action, data);
  const { routine } = (await call('save_routine', { input: { ...input, roleId: 'writer' } })) as {
    routine: Routine;
  };
  expect(routine).toMatchObject({ createdBy: 'scout', updatedBy: 'scout', roleId: 'writer' });
  await call('save_routine', {
    routineId: routine.id,
    input: { ...input, roleId: 'writer', name: 'Edited by another agent' },
  });
  expect(await call('routines')).toMatchObject({
    routines: expect.arrayContaining([
      expect.objectContaining({ id: routine.id, name: 'Edited by another agent' }),
    ]),
    now: expect.any(String),
    timezone: expect.any(String),
  });
  const source = daemon.service.board.get<Role>('role', 'scout');
  const restricted = {
    ...source,
    capabilities: { ...defaultCapabilities, invokeAgents: false, manageRoutines: false },
  };
  daemon.service.board.record('role', restricted, 'user', 'Revoked fixture capabilities');
  await expect(call('save_routine', { input })).rejects.toThrow('disabled');
  await expect(call('delete_routine', { routineId: routine.id })).rejects.toThrow('disabled');
  expect((await call('routines')).routines).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ id: routine.id })]),
  );
  await daemon.service.tickRoutines(at('09:00'));
  expect(stored(daemon, routine.id).runCount).toBe(0);
  daemon.service.board.record(
    'role',
    { ...source, capabilities: { ...defaultCapabilities, invokeAgents: false } },
    'user',
    'Restore own schedule capability',
  );
  await expect(call('save_routine', { input: { ...input, roleId: 'writer' } })).rejects.toThrow(
    'other roles',
  );
  const own = (await call('save_routine', { input })) as { routine: Routine };
  await call('delete_routine', { routineId: own.routine.id });
  const otherCard = daemon.service.createCard({
    company: 'Fictional Studio',
    title: 'Fictional job',
  });
  await expect(call('save_routine', { input: { ...input, cardId: otherCard.id } })).rejects.toThrow(
    'attached application',
  );
  // A user edit explicitly takes responsibility, so old author permissions no longer block it.
  const chat = vi
    .spyOn(adapters.demo, 'chat')
    .mockResolvedValue({ reply: 'Fictional scheduled writer.' });
  await request(`/routines/${routine.id}`, 'PUT', { ...input, roleId: 'writer' });
  await daemon.service.tickRoutines(at('09:01'));
  await finish(request, stored(daemon, routine.id).lastRunId!);
  expect(chat).toHaveBeenCalledTimes(1);
  daemon.service.capabilities.delete('routine-token');
  await expect(call('routines')).rejects.toThrow('expired');
});

it('persists schedules across restart and never replays an already dispatched occurrence', async () => {
  const chat = vi
    .spyOn(adapters.demo, 'chat')
    .mockResolvedValue({ reply: 'Fictional scheduled check.' });
  const { daemon, directory, request, port } = await setup();
  const once = daemon.service.saveRoutine(input);
  const repeat = daemon.service.saveRoutine({
    ...input,
    roleId: 'writer',
    name: 'Repeating check',
    intervalMinutes: 60,
  });
  await daemon.service.tickRoutines(at('09:00'));
  await finish(request, stored(daemon, once.id).lastRunId!);
  await finish(request, stored(daemon, repeat.id).lastRunId!);
  await daemon.close();
  resources.pop();
  const restarted = await createDaemon({
    dev: true,
    ui: false,
    directory,
    port,
    seedSkills: false,
  });
  resources.push({ daemon: restarted, directory });
  expect(restarted.service.routines()).toHaveLength(baseRoutines.length + 2);
  await restarted.service.tickRoutines(at('09:30'));
  expect(chat).toHaveBeenCalledTimes(2);
  await restarted.service.tickRoutines(at('12:30'));
  await vi.waitFor(() =>
    expect(
      restarted.service.board
        .list<Run>('run')
        .filter((run) => run.routineId === repeat.id && run.status === 'completed'),
    ).toHaveLength(2),
  );
  expect(stored(restarted, repeat.id)).toMatchObject({
    runCount: 2,
    nextRunAt: '2030-01-01T13:00:00.000Z',
  });
  expect(stored(restarted, once.id).runCount).toBe(1);
});

it('does not launch paused or unavailable roles and does not cancel active runs on delete', async () => {
  let complete!: (result: { reply: string }) => void;
  vi.spyOn(adapters.demo, 'chat').mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const { daemon, request } = await setup();
  const routine = daemon.service.saveRoutine(input);
  const role = daemon.service.board.get<Role>('role', 'scout');
  daemon.service.board.record('role', { ...role, enabled: false }, 'user', 'Paused');
  await daemon.service.tickRoutines(at('09:00'));
  expect(stored(daemon, routine.id).runCount).toBe(0);
  daemon.service.board.record('role', role, 'user', 'Resumed');
  const runtime = daemon.service.runtimes.find((runtime) => runtime.id === 'demo')!;
  runtime.available = false;
  await daemon.service.tickRoutines(at('09:01'));
  expect(stored(daemon, routine.id).runCount).toBe(0);
  runtime.available = true;
  await daemon.service.tickRoutines(at('09:02'));
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
  const runId = stored(daemon, routine.id).lastRunId!;
  daemon.service.deleteRoutine(routine.id);
  expect(daemon.service.board.get<Run>('run', runId).status).toBe('running');
  complete({ reply: 'Finished the existing action.' });
  await finish(request, runId);
  expect(stored(daemon, routine.id).deletedAt).not.toBeNull();
  expect(daemon.service.routines().some((item) => item.id === routine.id)).toBe(false);
});

it('seeds the initial job-posting check paused, runs when enabled, and preserves edits and deletion', async () => {
  const chat = vi
    .spyOn(adapters.demo, 'chat')
    .mockResolvedValue({ reply: 'Fictional posting check complete.' });
  const { daemon, directory, request, port } = await setup();
  const starter = baseRoutines[0]!;
  const initial = daemon.service.routines().find((item) => item.id === starter.id)!;
  expect(initial).toMatchObject({
    id: starter.id,
    name: starter.name,
    roleId: 'scout',
    content: starter.content,
    cron: starter.cron,
    cardId: null,
    conversationId: null,
    enabled: false,
    createdBy: 'user',
    updatedBy: 'user',
    runCount: 0,
    deletedAt: null,
  });
  expect(initial.nextRunAt).toBe(initial.startAt);
  // Stays paused even when its scheduled time passes.
  await daemon.service.tickRoutines(new Date(Date.parse(initial.nextRunAt!) + 60_000));
  expect(chat).not.toHaveBeenCalled();
  expect(stored(daemon, starter.id).runCount).toBe(0);
  // Editing, renaming and enabling persist and dispatch cleanly.
  const edited = (
    await request<Routine>(`/routines/${starter.id}`, 'PUT', {
      name: 'My daily posting check',
      roleId: initial.roleId,
      content: 'My custom posting check.',
      cardId: null,
      conversationId: null,
      startAt: initial.startAt,
      timezone: initial.timezone,
      cron: initial.cron,
      intervalMinutes: null,
      maxRuns: null,
      endsAt: null,
      enabled: true,
    })
  ).result;
  expect(edited.name).toBe('My daily posting check');
  await daemon.service.tickRoutines(new Date(Date.parse(edited.nextRunAt!) + 60_000));
  await finish(request, stored(daemon, starter.id).lastRunId!);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(chat.mock.calls[0]![0].request).toBe('My custom posting check.');
  // Restart and rebuild never overwrite edits or append duplicate starter events.
  daemon.service.board.rebuild();
  await daemon.service.initialize(false);
  expect(daemon.service.routines().filter((item) => item.id === starter.id)).toHaveLength(1);
  expect(stored(daemon, starter.id).name).toBe('My daily posting check');
  expect(
    daemon.service.board
      .events()
      .filter((event) => event.message.startsWith('Added starter routine')),
  ).toHaveLength(baseRoutines.length);
  // Deleting leaves a tombstone that survives restart and replay.
  await request(`/routines/${starter.id}`, 'DELETE');
  await daemon.close();
  resources.pop();
  const restarted = await createDaemon({
    dev: true,
    ui: false,
    directory,
    port,
    seedSkills: false,
  });
  resources.push({ daemon: restarted, directory });
  expect(restarted.service.routines().some((item) => item.id === starter.id)).toBe(false);
  expect(stored(restarted, starter.id).deletedAt).not.toBeNull();
  restarted.service.board.rebuild();
  await restarted.service.initialize(false);
  expect(restarted.service.routines().some((item) => item.id === starter.id)).toBe(false);
});

it.each(['manual', 'scheduled'])(
  'upgrades the original prompt on a %s Scout run and reports timeout progress',
  async (trigger) => {
    const { daemon, request } = await setup();
    const { service } = daemon;
    const { id, content } = jobPostingCheckRoutine;
    const initial = stored(daemon, id);
    const enabled = trigger === 'scheduled';
    const savedContent = enabled
      ? originalJobPostingCheckContent
      : originalJobPostingCheckContent.replaceAll('. ', '.\n\n');
    service.board.record(
      'routine',
      { ...initial, enabled, content: savedContent },
      'system',
      'Seeded routine from a prior version',
    );
    const { result: snapshot } = await request<Snapshot>('/snapshot');
    expect(snapshot.routines.find((routine) => routine.id === id)).toMatchObject({
      content,
      enabled,
    });
    const progress = `📋 **${jobPostingCheckProgress}** — checked 2 of 4 links. Still open: 1. Closed: 0. Could not verify: 3 (2 unchecked).`;
    const timeout = new RuntimeTimeoutError();
    const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(async (chat) => {
      const token = chat.mcp.env.PITCHCREW_RUN_TOKEN;
      await service.agentCall(token, 'report_progress', {
        content: `${jobPostingCheckProgress} — checked 0 of 4 links.`,
      });
      await service.agentCall(token, 'report_progress', { content: progress });
      await service.agentCall(token, 'report_progress', { content: 'Checking a careers page.' });
      for (let i = 0; i < activityLimits.entries; i++)
        chat.onActivity?.({
          id: `fixture-step-${i}`,
          kind: 'tool',
          label: 'Checked a fictional careers page',
          status: 'completed',
        });
      throw timeout;
    });

    if (enabled) await service.tickRoutines(new Date(Date.parse(initial.nextRunAt!) + 60_000));
    else await service.runRoutine(id);
    const runId = stored(daemon, id).lastRunId!;
    await waitForSnapshot(request, (snapshot) =>
      snapshot.runs.some((run) => run.id === runId && run.status === 'failed'),
    );

    const [sent] = chat.mock.calls[0]!;
    expect(sent.request).toContain(content);
    expect(sent.request).toContain(new Date(sent.deadline!.expiresAt - 5 * 60_000).toISOString());
    expect(sent.request).not.toContain(savedContent);
    expect(stored(daemon, id)).toMatchObject({ content: savedContent, enabled });
    expect(service.board.list<ChatMessage>('message')).toContainEqual(
      expect.objectContaining({
        runId,
        content: `${timeout.message}\n\nLast saved partial report\n\n${progress}`,
      }),
    );
  },
);

it('keeps Scout cancellation text unchanged after a recorded tally', async () => {
  const { daemon, request } = await setup();
  const { service } = daemon;
  const readyToCancel = vi.fn();
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (chat) => {
    await service.agentCall(chat.mcp.env.PITCHCREW_RUN_TOKEN, 'report_progress', {
      content: `${jobPostingCheckProgress} — checked 1 of 2 links.`,
    });
    return new Promise((_, reject) => {
      chat.signal.addEventListener('abort', () => reject(new Error('Run cancelled.')), {
        once: true,
      });
      readyToCancel();
    });
  });

  const { runId } = await service.runRoutine(jobPostingCheckRoutine.id);
  await vi.waitFor(() => expect(readyToCancel).toHaveBeenCalledOnce());
  await request(`/runs/${runId}/cancel`, 'POST');
  await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some((run) => run.id === runId && run.status === 'cancelled'),
  );
  const message = service.board
    .list<ChatMessage>('message')
    .find((entry) => entry.runId === runId && entry.content.startsWith('Run cancelled.'));
  expect(message?.content).toBe('Run cancelled.');
});

it('skips seeding a starter routine when its target role is retired', async () => {
  const { daemon } = await setup();
  const starter = baseRoutines[0]!;
  // Clear seeded routines and retire Scout before re-running startup seeding.
  daemon.service.board.db.prepare("DELETE FROM entities WHERE kind = 'routine'").run();
  const scout = daemon.service.board.get<Role>('role', 'scout');
  daemon.service.board.record(
    'role',
    { ...scout, enabled: false, retiredAt: '2030-01-01T00:00:00.000Z' },
    'user',
    'Retired scout fixture',
  );
  await daemon.service.initialize(false);
  expect(daemon.service.routines().some((item) => item.id === starter.id)).toBe(false);
});

it('runs a paused, scheduled, or finished routine on demand without altering its schedule', async () => {
  const chat = vi
    .spyOn(adapters.demo, 'chat')
    .mockResolvedValue({ reply: 'Fictional manual check complete.' });
  const { daemon, request } = await setup();
  const paused = daemon.service.saveRoutine({
    ...input,
    name: 'Paused manual routine',
    intervalMinutes: 60,
    enabled: false,
  });
  const originalNext = paused.nextRunAt;

  const first = await request<{
    routine: Routine;
    status: 'started' | 'queued';
    runId: string | null;
  }>(`/routines/${paused.id}/run`, 'POST');
  expect(first.response.status).toBe(200);
  expect(first.result.status).toBe('started');
  expect(first.result.runId).toBeTruthy();
  expect(first.result.routine).toMatchObject({
    enabled: false,
    nextRunAt: originalNext,
    runCount: 1,
    lastRunId: first.result.runId,
    error: '',
  });
  const snapshot = await finish(request, first.result.runId!);
  expect(snapshot.runs.find((run) => run.id === first.result.runId)).toMatchObject({
    routineId: paused.id,
    status: 'completed',
  });
  expect(snapshot.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: 'system',
        content: `Routine run:\n${input.content}`,
      }),
      expect.objectContaining({
        from: 'scout',
        to: 'user',
        content: 'Fictional manual check complete.',
      }),
    ]),
  );

  // A completed one-time routine (nextRunAt: null) can still be run on demand anytime.
  const once = daemon.service.saveRoutine({ ...input, name: 'One-time routine' });
  await daemon.service.tickRoutines(at('09:00'));
  await finish(request, stored(daemon, once.id).lastRunId!);
  expect(stored(daemon, once.id)).toMatchObject({ runCount: 1, nextRunAt: null });
  const rerun = await request<{ routine: Routine; status: string; runId: string | null }>(
    `/routines/${once.id}/run`,
    'POST',
  );
  expect(rerun.response.status).toBe(200);
  expect(rerun.result.status).toBe('started');
  expect(rerun.result.routine).toMatchObject({ runCount: 2, nextRunAt: null });
  await finish(request, rerun.result.runId!);

  // Running an enabled routine early keeps its next scheduled occurrence intact.
  const repeating = daemon.service.saveRoutine({
    ...input,
    name: 'Repeating routine',
    intervalMinutes: 60,
    enabled: true,
  });
  const early = await daemon.service.runRoutine(repeating.id, at('08:30'));
  expect(early.routine).toMatchObject({
    enabled: true,
    nextRunAt: '2030-01-01T09:00:00.000Z',
    runCount: 1,
  });
  await finish(request, early.runId!);
  await daemon.service.tickRoutines(at('09:00'));
  await finish(request, stored(daemon, repeating.id).lastRunId!);
  expect(stored(daemon, repeating.id)).toMatchObject({
    runCount: 2,
    nextRunAt: '2030-01-01T10:00:00.000Z',
  });
  expect(chat).toHaveBeenCalledTimes(5);
});

it('queues a job-attached manual run behind busy job work and blocks overlapping or invalid manual runs', async () => {
  let releaseFirst!: (result: { reply: string }) => void;
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseFirst = resolve;
      }),
  );
  chat.mockResolvedValue({ reply: 'Fictional queued routine reply.' });
  const { daemon, request } = await setup();
  const card = daemon.service.createCard({ company: 'Fictional Co', title: 'Engineer' });
  const thread = daemon.service.createConversation({
    title: 'Fictional Co chat',
    participants: ['scout'],
    cardId: card.id,
  });
  await request(`/conversations/${thread.id}/messages`, 'POST', { content: 'Hold the job queue.' });
  await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));

  const attached = daemon.service.saveRoutine({
    ...input,
    name: 'Attached manual routine',
    cardId: card.id,
    enabled: false,
  });
  const queued = await request<{
    routine: Routine;
    status: 'started' | 'queued';
    runId: string | null;
    requestId: string | null;
  }>(`/routines/${attached.id}/run`, 'POST');
  expect(queued.response.status).toBe(200);
  expect(queued.result).toMatchObject({ status: 'queued', runId: null });
  expect(queued.result.requestId).toBeTruthy();

  // Pressing Run again while queued is refused without duplicating requests.
  const duplicate = await request(`/routines/${attached.id}/run`, 'POST');
  expect(duplicate.response.status).toBe(400);

  releaseFirst({ reply: 'Done holding.' });
  await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some((run) => run.routineId === attached.id && run.status === 'completed'),
  );

  // Refuses paused roles, deleted routines, and job-free Submitter routines without stamping routine.error.
  const submitterRoutine = daemon.service.saveRoutine({
    ...input,
    name: 'Job-free submitter',
    roleId: 'submitter',
    enabled: false,
  });
  const submitterFail = await request(`/routines/${submitterRoutine.id}/run`, 'POST');
  expect(submitterFail.response.status).toBe(400);
  expect(stored(daemon, submitterRoutine.id).error).toBe('');

  const role = daemon.service.board.get<Role>('role', 'scout');
  daemon.service.board.record('role', { ...role, enabled: false }, 'user', 'Paused scout');
  const pausedRoleFail = await request(`/routines/${attached.id}/run`, 'POST');
  expect(pausedRoleFail.response.status).toBe(400);
  daemon.service.board.record('role', role, 'user', 'Resumed scout');

  await request(`/routines/${attached.id}`, 'DELETE');
  const deletedFail = await request(`/routines/${attached.id}/run`, 'POST');
  expect(deletedFail.response.status).toBe(400);
});
