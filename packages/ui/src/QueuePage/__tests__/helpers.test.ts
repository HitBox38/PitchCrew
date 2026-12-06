import { describe, expect, it } from 'vitest';
import type { ChatRequest, Role, WorkQueueView } from '@pitchcrew/core';
import { queueTone } from '@/lib/work-queue.ts';
import { brief, card, snapshot } from '@/lib/__tests__/attention-fixture.ts';
import { runtime } from '@/lib/__tests__/crew-lens-fixture.ts';
import { classifyQueues } from '../classify.ts';
import {
  placeLabel,
  queueMoves,
  queueRequestHeading,
  slotFact,
  slotSummaryParts,
  subsequentRequests,
} from '../helpers.ts';

it('colours a queue bead by who must act next', () => {
  expect(queueTone({ state: 'running' })).toBe('plum');
  expect(queueTone({ state: 'waiting' })).toBe('ochre');
  expect(queueTone({ state: 'blocked' })).toBe('ochre');
  expect(queueTone({ state: 'paused', pauseKind: 'failed' })).toBe('rose');
  expect(queueTone({ state: 'paused', pauseKind: 'interrupted' })).toBe('ochre');
  expect(queueTone({ state: 'paused', pauseKind: 'user' })).toBeUndefined();
  expect(queueTone({ state: 'ready' })).toBeUndefined();
});

it('moves a waiting item up, down, to top or to end, never past the running head', () => {
  const line = ['running', 'a', 'b', 'c', 'd'].map((id) => ({ id }));
  const head = 1;
  const sent: (string | null)[] = [];
  const move = (beforeId: string | null) => () => void sent.push(beforeId);
  const first = queueMoves(line, 1, head, move);
  expect(first.up).toBeUndefined();
  expect(first.makeNext).toBeUndefined();
  expect(first.toEnd).toBeDefined();
  first.down?.();
  const third = queueMoves(line, 3, head, move);
  third.up?.();
  third.down?.();
  third.makeNext?.();
  third.toEnd?.();
  const last = queueMoves(line, 4, head, move);
  expect(last.down).toBeUndefined();
  expect(last.toEnd).toBeUndefined();
  last.up?.();
  expect(sent).toEqual(['c', 'b', null, 'a', null, 'c']);
  const shown = line.slice(0, 4);
  const subset: (string | null)[] = [];
  queueMoves(shown, 2, head, (beforeId) => () => void subset.push(beforeId)).down?.();
  expect(subset).toEqual([null]);
  expect(queueMoves(shown, 3, head, move).down).toBeUndefined();
});

it('formats title slot facts and renders the summary line only when background or over-limit', () => {
  expect(slotFact(0, 5)).toBe('0 of 5 slots');
  expect(slotFact(2, 5)).toBe('2 of 5 slots · 3 free');
  expect(slotFact(4, 4)).toBe('4 of 4 slots');
  expect(slotSummaryParts({ active: 2, concurrency: 5, background: 0, queues: [] })).toBeNull();
  expect(slotSummaryParts({ active: 4, concurrency: 4, background: 1, queues: [] })).toEqual({
    lead: '3 queues and 1 background routine',
    tail: '',
    over: false,
  });
  expect(slotSummaryParts({ active: 4, concurrency: 3, background: 0, queues: [] })).toEqual({
    lead: '4 of 3 slots in use',
    tail: 'Running work finishes before new work starts.',
    over: true,
  });
});

it('matches Home vocabulary for Starting, Checking runtimes, Next in line and numbered places', () => {
  expect(placeLabel('checking')).toBe('Checking runtimes…');
  expect(placeLabel('starting')).toBe('Starting');
  expect(placeLabel(1)).toBe('Next in line');
  expect(placeLabel(2)).toBe('2nd in line');
  expect(placeLabel(3)).toBe('3rd in line');
  expect(queueRequestHeading(1, 0, false, true, true)).toBe('Edit step');
  expect(queueRequestHeading(1, 0, false, true, false)).toBe('Step options');
  expect(queueRequestHeading(1, 0, false, false, false)).toBe('1 step');
  expect(queueRequestHeading(2, 0, false, true, false)).toBe('2 steps');
});

it('excludes currently engaged requests for any queue holding an active slot', () => {
  const active = {
    id: 'r1',
    deliveries: [{ roleId: 'writer', status: 'running', runId: 'run-1', error: '' }],
  } as ChatRequest;
  const queued = {
    id: 'r2',
    deliveries: [{ roleId: 'reviewer', status: 'queued', runId: null, error: '' }],
  } as ChatRequest;
  const running = { state: 'running', requests: [active, queued] } as WorkQueueView;
  expect(subsequentRequests(running).map((r) => r.id)).toEqual(['r2']);
  const launching = {
    state: 'ready',
    holdsSlot: true,
    requests: [active, queued],
  } as WorkQueueView;
  expect(subsequentRequests(launching, true).map((r) => r.id)).toEqual(['r2']);
  expect(subsequentRequests(launching, false).map((r) => r.id)).toEqual(['r1', 'r2']);
});

describe('classifyQueues', () => {
  const baseRoles: Role[] = [
    { id: 'scout', name: 'Scout', enabled: true, runtime: 'demo', model: '' } as Role,
    { id: 'writer', name: 'Writer', enabled: false, runtime: 'demo', model: '' } as Role,
    {
      id: 'retired',
      name: 'Retired',
      enabled: true,
      runtime: 'cursor-agent',
      model: '',
    } as unknown as Role,
    { id: 'missing', name: 'Missing', enabled: true, runtime: 'codex', model: '' } as Role,
  ];
  const makeQueue = (id: string, fields: Partial<WorkQueueView>): WorkQueueView => ({
    id,
    cardId: null,
    threadId: id,
    order: 1,
    paused: false,
    reason: '',
    updatedAt: '',
    title: id,
    state: 'ready',
    requests: [],
    runs: [],
    tasks: [],
    ...fields,
  });
  const req = (
    id: string,
    roleId: string,
    status: ChatRequest['deliveries'][number]['status'] = 'queued',
    extra: Partial<ChatRequest> = {},
  ): ChatRequest => ({
    id,
    messageId: `msg-${id}`,
    threadId: 't',
    content: 'Work',
    attachments: [],
    createdAt: '',
    order: 1,
    deliveries: [{ roleId, status, runId: null, error: '' }],
    ...extra,
  });

  it('classifies every queue state accurately, including launching slots, holds and start targets', () => {
    const quill = card('quill', { state: 'shortlisted', applicationContext: brief() });
    const data = snapshot({
      cards: [quill],
      roles: baseRoles,
      runtimes: [runtime('demo')],
      queue: {
        concurrency: 2,
        active: 1,
        background: 0,
        queues: [
          makeQueue('q-slot', {
            state: 'ready',
            holdsSlot: true,
            requests: [req('r-active', 'scout', 'running'), req('r-later', 'scout', 'queued')],
          }),
          makeQueue('q-blocked-agent', { state: 'ready', requests: [req('r1', 'writer')] }),
          makeQueue('q-retired-runtime', { state: 'ready', requests: [req('r1b', 'retired')] }),
          makeQueue('q-missing-runtime', { state: 'ready', requests: [req('r1c', 'missing')] }),
          makeQueue('job:quill', {
            cardId: 'quill',
            state: 'ready',
            requests: [req('r-brief', 'scout', 'queued', { boardAction: 'draft' })],
          }),
          makeQueue('q-ready', { state: 'ready', requests: [req('r2', 'scout')] }),
          makeQueue('q-paused', { state: 'paused', paused: true, pauseKind: 'user' }),
          makeQueue('q-checking', { state: 'blocked', checkingRuntimes: true, reason: 'Pending…' }),
          makeQueue('q-failed', {
            state: 'paused',
            paused: true,
            pauseKind: 'failed',
            checkingRuntimes: true,
            reason: 'Boom',
          }),
          makeQueue('q-interrupted', {
            state: 'paused',
            paused: true,
            pauseKind: 'interrupted',
            reason: 'Daemon restarted',
          }),
          makeQueue('q-limit', {
            state: 'paused',
            paused: true,
            pauseKind: 'limit',
            runtimeHold: { runtime: 'codex', roleId: 'scout' },
            reason: 'Usage limit reached',
          }),
          makeQueue('q-waiting', { state: 'waiting', checkingRuntimes: true }),
        ],
      },
    });

    const sections = classifyQueues(data);
    expect(sections.working.map((entry) => entry.queue.id)).toEqual(['q-slot']);
    expect(sections.working[0]?.afterRequests.map((r) => r.id)).toEqual(['r-later']);
    expect(sections.upNext.map((entry) => [entry.queue.id, entry.place])).toEqual([
      ['q-ready', 'starting'],
      ['q-checking', 'checking'],
    ]);
    expect(sections.needsYou.map((entry) => [entry.queue.id, entry.kind])).toEqual([
      ['q-waiting', 'waiting'],
      ['q-failed', 'failed'],
      ['q-interrupted', 'interrupted'],
      ['q-limit', 'limit'],
      ['job:quill', 'blocked'],
      ['q-blocked-agent', 'start'],
      ['q-retired-runtime', 'start'],
      ['q-missing-runtime', 'start'],
    ]);
    expect(
      sections.needsYou.find((e) => e.queue.id === 'q-retired-runtime')?.startBlock?.target,
    ).toBe('crew');
    expect(
      sections.needsYou.find((e) => e.queue.id === 'q-missing-runtime')?.startBlock?.target,
    ).toBe('settings');
    expect(sections.paused.map((queue) => queue.id)).toEqual(['q-paused']);
  });
});
