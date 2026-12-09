import { expect, it } from 'vitest';
import type { Run, RunActivity } from '@pitchcrew/core';
import { activityPreview, activitySummary, blockedSteps } from '../activity-summary.ts';

const at = '2026-11-06T16:00:00.000Z';
const entry = (
  id: string,
  kind: RunActivity['kind'],
  status: RunActivity['status'] = 'completed',
): RunActivity => ({
  id,
  kind,
  status,
  label: id,
  text: kind === 'commentary' ? id : undefined,
  startedAt: at,
  finishedAt: status === 'running' ? null : at,
});
const run = (status: Run['status'], activity: RunActivity[]): Run => ({
  id: 'run',
  roleId: 'scout',
  runtime: 'codex',
  cardId: null,
  status,
  message: '',
  startedAt: at,
  finishedAt: status === 'running' ? null : at,
  activity,
});

it('drops thinking text from the collapsed preview', () => {
  const thinking = {
    ...entry('thinking', 'reasoning', 'running'),
    text: 'https://example.com/secret',
  };
  const preview = activityPreview(run('running', [thinking]));
  expect(preview.map((item) => item.id)).toEqual(['thinking']);
  expect(preview[0]?.text).toBeUndefined();
  const interrupted = { ...thinking, status: 'interrupted' as const };
  const stopped = activityPreview(run('cancelled', [interrupted]));
  expect(stopped.map((item) => item.id)).toEqual(['thinking']);
  expect(stopped[0]?.text).toBeUndefined();
});

it('keeps the latest failed or interrupted step visible after settlement', () => {
  const entries = [
    entry('failure', 'tool', 'failed'),
    entry('recovery', 'tool'),
    entry('stopped', 'tool', 'interrupted'),
  ];
  for (const status of ['completed', 'failed', 'waiting', 'cancelled'] as const)
    expect(activityPreview(run(status, entries)).map((item) => item.id)).toEqual(['failure']);
  expect(activityPreview(run('completed', entries.slice(1))).map((item) => item.id)).toEqual([
    'stopped',
  ]);
  expect(activitySummary(entries)).toBe('3 steps · 1 failed · 1 interrupted');
});

it('treats a pause for a user takeover as neither a failure nor a settled issue', () => {
  const paused = {
    ...entry('paused', 'tool', 'interrupted'),
    label: 'Paused while you had control',
  };
  const entries = [entry('inspect', 'tool'), paused, entry('click', 'tool')];
  expect(activityPreview(run('completed', entries))).toEqual([]);
  expect(activitySummary(entries)).toBe('3 steps · paused while you had control');
});

it('finds the call blocked on the user by its exact label, leaving parallel calls working', () => {
  const browser = { ...entry('browser', 'tool', 'running'), label: 'Click “Learn more”' };
  const connector = {
    ...entry('connector', 'tool', 'running'),
    label: 'Reading connected sources',
  };
  expect([...blockedSteps([browser, connector], ['Click “Learn more”'])]).toEqual(['browser']);
  expect(blockedSteps([browser, connector], undefined).size).toBe(0);
  expect(blockedSteps([connector], ['Click “Learn more”']).size).toBe(0);
  // Asked but not yet carried out, the request waits whatever the agent does next; only its
  // latest row, since an earlier identical request may have lapsed.
  const lapsed = { ...entry('lapsed', 'tool'), label: 'Asked to click “Learn more”' };
  const asked = { ...entry('asked', 'tool'), label: 'Asked to click “Learn more”' };
  const askedIds = blockedSteps(
    [lapsed, asked, connector],
    ['Click “Learn more”', 'Asked to click “Learn more”'],
  );
  expect([...askedIds]).toEqual(['asked']);
  // Once the current request's call runs, only that running row waits; the lapsed identical
  // "Asked to …" row never regains the waiting state, wherever commentary splits the steps.
  const running = { ...entry('current', 'tool', 'running'), label: 'Click “Learn more”' };
  expect([
    ...blockedSteps(
      [lapsed, entry('note', 'commentary'), running],
      ['Click “Learn more”', 'Asked to click “Learn more”'],
    ),
  ]).toEqual(['current']);
  // The collapsed turn previews that waiting request, not a later finished step.
  expect(
    activityPreview(run('running', [lapsed, asked, connector]), true, askedIds).map(
      (item) => item.id,
    ),
  ).toEqual(['asked']);
  // While the user holds the page, every browser call waits (a page read included).
  const read = { ...entry('read', 'tool', 'running'), label: 'Reading the page' };
  expect([...blockedSteps([read, connector], ['Reading the page', 'Click “Learn more”'])]).toEqual([
    'read',
  ]);
});

it('matches only browser steps, and older steps saved without a kind, as waiting on the user', () => {
  const labels = ['Reading the page', 'Asked to click “Learn more”'];
  const step = (
    id: string,
    label: string,
    tool: RunActivity['tool'],
    status: RunActivity['status'] = 'running',
  ): RunActivity => ({ ...entry(id, 'tool', status), label, tool });
  // A runtime's own tool, or a crew tool, whose words happen to equal a browser label.
  const native = step('native', labels[0], 'read');
  const asked = step('asked', labels[1], 'command', 'completed');
  expect([
    ...blockedSteps(
      [native, step('browser', labels[0], 'browser'), step('legacy', labels[0], undefined)],
      labels,
    ),
  ]).toEqual(['browser', 'legacy']);
  expect(blockedSteps([native, asked], labels).size).toBe(0);
  expect([...blockedSteps([{ ...asked, tool: 'browser' }], labels)]).toEqual(['asked']);
});
