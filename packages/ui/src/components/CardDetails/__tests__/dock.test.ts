import { expect, it, vi } from 'vitest';
import type { Run } from '@pitchcrew/core';
import type { CardDetailsModel } from '../types.ts';
import { jobDock } from '../dock.ts';
import { jobNextAction } from '../next-action.ts';

const model = (patch: Partial<CardDetailsModel> = {}): CardDetailsModel =>
  ({
    card: { id: 'job', state: 'shortlisted', owner: null, packet: null, fit: 82 },
    data: {
      roles: [{ id: 'writer', name: 'Writer', enabled: true, runtime: 'demo' }],
      runs: [],
      runtimes: [{ id: 'demo', available: true, applicationIsolation: true }],
      profile: [{ content: 'Fictional experience' }],
      approvals: [],
      userInputs: [],
    },
    brief: {
      current: { context: {} },
      confirmed: true,
      draft: { requirements: [] },
      roleId: 'writer',
      startDraft: vi.fn(),
    },
    work: { pending: undefined, starting: false, spinning: false },
    agents: [],
    exported: false,
    runRole: 'writer',
    act: vi.fn(),
    openApplication: vi.fn(),
    setTab: vi.fn(),
    openChat: vi.fn(),
    ...patch,
  }) as unknown as CardDetailsModel;
const dock = (value: CardDetailsModel) => jobDock(value, jobNextAction(value));

it('keeps a failed run as evidence beside the next valid action', () => {
  const failed = { id: 'old', status: 'failed', message: 'Rate limit reached.' } as Run;
  const value = model({ failed });
  expect(jobNextAction(value).label).toBe('Draft application');
  expect(dock(value)).toMatchObject({
    material: 'raised',
    line: 'Ready to draft your application',
    failure: 'Rate limit reached.',
  });
});

it('keeps a running agent first while another waits with a question, without hiding it', () => {
  const working = { id: 'work', roleId: 'writer', status: 'running' } as Run;
  const asking = { id: 'ask', roleId: 'reviewer', status: 'waiting', threadId: 'chat' } as Run;
  const base = model({
    run: working,
    agents: [
      { run: working, name: 'Writer' },
      { run: asking, name: 'Reviewer' },
    ],
  });
  const value = {
    ...base,
    data: {
      ...base.data,
      userInputs: [{ runId: 'ask', status: 'pending', question: 'Which evidence?' }],
    },
  } as unknown as CardDetailsModel;
  // The live run owns the dock; the question stays on the Reviewer's header chip and in chat.
  expect(jobNextAction(value).kind).toBe('running');
  expect(dock(value)).toMatchObject({ material: 'rest', line: 'Writer is working' });
});

it('names a request in flight in the sentence and keeps the step and its controls', () => {
  const pending = { cardId: 'job', path: '/queue/actions', label: 'Starting agent…' };
  const value = model({ work: { pending, starting: false, spinning: true } as never });
  expect(dock(value)).toMatchObject({
    material: 'raised',
    line: 'Starting agent…',
    detail: 'Writer · Demo · No AI calls',
  });
  expect(jobNextAction(value)).toMatchObject({ kind: 'draft', disabled: false });
});

it('names the agent and runtime when a non-isolated runtime blocks packet review', () => {
  const value = model({
    card: { id: 'job', state: 'in_review', owner: null, packet: {}, fit: 82 },
    brief: { ...model().brief, reviewer: { id: 'reviewer' } },
    data: {
      ...model().data,
      roles: [{ id: 'reviewer', name: 'Reviewer', enabled: true, runtime: 'grok' }],
      runtimes: [{ id: 'grok', available: true }],
    },
  } as unknown as Partial<CardDetailsModel>);
  expect(jobNextAction(value)).toMatchObject({ label: 'Review packet', disabled: true });
  expect(dock(value)).toMatchObject({
    line: 'Finish setup to continue',
    detail:
      'Reviewer runs on Grok Build, which can’t isolate application work. Choose an isolated runtime for Reviewer in Crew.',
  });
});
