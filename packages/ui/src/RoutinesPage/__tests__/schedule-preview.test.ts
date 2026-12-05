import { expect, it } from 'vitest';
import type { Routine } from '@pitchcrew/core';
import { initialDraft } from '../helpers.ts';
import { nextRunLine, nextRunPreview } from '../schedule-preview.ts';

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
