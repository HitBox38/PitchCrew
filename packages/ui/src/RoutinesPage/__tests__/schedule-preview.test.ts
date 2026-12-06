import { expect, it } from 'vitest';
import type { Role, Routine, Run, RuntimeInfo } from '@pitchcrew/core';
import { initialDraft } from '../helpers.ts';
import {
  nextRunLine,
  nextRunPreview,
  routineActivity,
  routineRunBlock,
  routineStatus,
} from '../schedule-preview.ts';

const draft = {
  ...initialDraft(null),
  name: 'Fictional routine',
  content: 'Fictional action',
  timezone: 'Asia/Jerusalem',
  startLocal: '2030-01-05T09:00', // A Saturday.
  endLocal: '',
};

it('previews the first run the daemon will schedule for preset repeats', () => {
  expect(nextRunPreview({ ...draft, frequency: 'once' })).toBe('2030-01-05T07:00:00.000Z');
  expect(nextRunPreview({ ...draft, frequency: 'interval', interval: '2', unit: 'hours' })).toBe(
    '2030-01-05T07:00:00.000Z',
  );
  expect(nextRunPreview({ ...draft, frequency: 'weekdays' })).toBe('2030-01-07T07:00:00.000Z');
  expect(nextRunPreview({ ...draft, frequency: 'weekly' })).toBe('2030-01-05T07:00:00.000Z');
  expect(nextRunPreview({ ...draft, frequency: 'monthly', startLocal: '2030-01-31T09:00' })).toBe(
    '2030-01-31T07:00:00.000Z',
  );
  expect(nextRunPreview({ ...draft, frequency: 'custom' })).toBeUndefined();
  expect(
    nextRunPreview({ ...draft, frequency: 'weekdays', endLocal: '2030-01-06T09:00' }),
  ).toBeNull();
});

it('never promises a next run for a paused routine', () => {
  const routine = {
    enabled: true,
    nextRunAt: '2030-01-05T07:00:00.000Z',
    timezone: 'Asia/Jerusalem',
  } as Routine;
  expect(nextRunLine(routine)).toMatch(/^Next .+ · Asia\/Jerusalem$/);
  expect(nextRunLine({ ...routine, enabled: false })).toBe('Paused — no run scheduled');
  expect(nextRunLine({ ...routine, nextRunAt: null })).toBe('No run scheduled');
});

it('reports runnable, active and blocked states for manual routine runs', () => {
  const role = {
    id: 'scout',
    name: 'Scout',
    enabled: true,
    runtime: 'demo',
    retiredAt: null,
  } as unknown as Role;
  const runtime = { id: 'demo', available: true } as RuntimeInfo;
  const routine = {
    id: 'routine-1',
    roleId: 'scout',
    cardId: null,
    enabled: false,
    nextRunAt: null,
    lastRunId: null,
    error: '',
  } as Routine;
  const baseData = {
    roles: [role],
    runtimes: [runtime],
    cards: [],
    runs: [] as Run[],
    tasks: [],
    chatRequests: [],
  };

  expect(routineRunBlock(routine, baseData)).toBe('');
  expect(routineStatus(routine, role, undefined)).toEqual({ label: 'Finished', tone: 'done' });

  const runningData = {
    ...baseData,
    runs: [{ id: 'run-1', routineId: 'routine-1', status: 'running' } as Run],
  };
  expect(routineActivity(routine, runningData)).toBe('running');
  expect(routineRunBlock(routine, runningData)).toBe('This routine is already running.');
  expect(routineStatus(routine, role, undefined, 'running')).toEqual({
    label: 'Running',
    tone: 'plum',
  });

  const queuedData = {
    ...baseData,
    chatRequests: [
      {
        id: 'req-1',
        routine: { routineId: 'routine-1', scheduledFor: '2030-01-01T09:00:00.000Z' },
        deliveries: [{ roleId: 'scout', status: 'queued' as const, runId: null, error: '' }],
      },
    ],
  } as unknown as typeof baseData;
  expect(routineActivity(routine, queuedData)).toBe('queued');
  expect(routineRunBlock(routine, queuedData)).toBe('This routine is already queued.');
  expect(routineStatus(routine, role, undefined, 'queued')).toEqual({
    label: 'Queued',
    tone: undefined,
  });

  expect(routineRunBlock(routine, { ...baseData, roles: [{ ...role, enabled: false }] })).toBe(
    'Enable Scout in Crew first.',
  );
  expect(
    routineRunBlock(routine, { ...baseData, runtimes: [{ ...runtime, available: false }] }),
  ).toBe('This runtime is not installed. Check Crew settings.');
});
