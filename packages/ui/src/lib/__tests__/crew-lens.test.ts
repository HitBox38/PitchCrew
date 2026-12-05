import { describe, expect, it } from 'vitest';
import type { Conversation, Snapshot, WorkQueueView } from '@pitchcrew/core';
import { attentionItems } from '../attention.ts';
import { crewLens, isLensGroup, stampText, type LensEntry, type LensRow } from '../crew-lens.ts';
import { liveRunIndex } from '../live-runs.ts';
import { sinceLabel } from '../time.ts';
import {
  ago,
  attempt,
  brief,
  browserApproval,
  card,
  delivery,
  everyKind,
  now,
  question,
  queue,
  request,
  roles,
  run,
  snapshot,
  task,
} from './attention-fixture.ts';
import { cast, installed, routine, runtime, waiting } from './crew-lens-fixture.ts';

// Crew's At work lens on fictional snapshots: every entry source, the order inside a row, groups,
// pebbles, idle facts and the row order, in Crew's compact time style.

/** The lens of a snapshot whose agents' runtime is installed unless the test lists runtimes. */
const lens = (data: Snapshot, at = now) => {
  const ready = installed(data);
  return crewLens(ready, attentionItems(ready), liveRunIndex(ready), at);
};
const row = (rows: LensRow[], roleId: string) => rows.find((item) => item.roleId === roleId)!;
const entries = (item: LensRow) =>
  item.items.flatMap((entry) => (isLensGroup(entry) ? entry.entries : [entry]));
const groups = (item: LensRow) => item.items.filter(isLensGroup);
const singles = (item: LensRow) => item.items.filter((entry) => !isLensGroup(entry)) as LensEntry[];

describe('entries', () => {
  it('shows every executing run of an agent at once, with its follow-up and live step', () => {
    const data = cast({
      activityRuns: [
        run('run-acme', {
          cardId: 'acme',
          threadId: 't-acme',
          purpose: 'application-draft',
          startedAt: ago(12),
          activity: [
            {
              id: 'step-1',
              kind: 'tool',
              label: 'Writing the cover letter',
              status: 'running',
              startedAt: ago(1),
              finishedAt: null,
            },
          ],
        }),
      ],
    });
    const writer = row(lens(data), 'writer');
    expect(writer.items.slice(0, 2)).toMatchObject([
      {
        key: 'run:run-acme',
        state: 'running',
        tone: 'plum',
        live: true,
        subject: 'Acme Robotics',
        action: 'Drafting the packet',
        detail: 'Writing the cover letter',
        stamp: { word: 'running', time: '12m' },
        queueId: 'job:acme',
        runId: 'run-acme',
        threadId: 't-acme',
      },
      {
        key: 'run:run-globex',
        subject: 'Globex',
        action: 'Follow-up for Reviewer',
        followUpFor: 'Reviewer',
        stamp: { word: 'running', time: '5m' },
      },
    ]);
    expect(writer.live).toBe(true);
  });

  it('includes a job-free routine run, after the runs in job queues', () => {
    const data = cast({
      runs: [
        ...cast().runs,
        run('run-routine', {
          roleId: 'scout',
          routineId: 'routine-1',
          threadId: 't-routine',
          startedAt: ago(30),
        }),
      ],
      routines: [routine({})],
    });
    const scout = singles(row(lens(data), 'scout')).filter((entry) => entry.state === 'running');
    expect(scout.map((entry) => entry.subject)).toEqual(['Lumen Labs', 'Morning scan']);
    expect(scout[1]).toMatchObject({
      queueId: null,
      action: '',
      stamp: { word: 'running', time: '30m' },
    });
  });

  it('shows a browser request as the asking agent’s wait, never as working, without its own approval', () => {
    const submitter = row(lens(cast()), 'submitter');
    expect(submitter.items).toEqual([
      expect.objectContaining({
        key: 'browser:approval-1',
        state: 'asks',
        tone: 'ochre',
        live: false,
        // A chat run with no purpose, routine, request or follow-up names no work of its own.
        action: '',
        subject: 'Initech',
        itemKey: 'browser:approval-1',
        runId: 'run-submit',
        stamp: { word: 'waiting', time: '4m' },
        detail:
          'Waiting for your OK: Click “Submit application” on jobs.example.com · holds its work slot',
      }),
    ]);
    expect(submitter.live).toBe(false);
    expect(submitter.pebble).toBe('ochre');
  });

  it('leaves out automatic browser records: their run is working', () => {
    const data = cast({ computerApprovals: [browserApproval('approval-1', { automatic: true })] });
    expect(row(lens(data), 'submitter').items).toMatchObject([
      { key: 'run:run-submit', state: 'running' },
    ]);
  });

  it('shows a pending question with its job’s next action, its slot released', () => {
    const asks = singles(row(lens(cast()), 'writer')).filter((entry) => entry.state === 'asks');
    expect(asks).toEqual([
      expect.objectContaining({
        key: 'question:question-1',
        subject: 'Umbra Health',
        action: 'Draft application',
        detail: 'Waiting for your answer · slot released',
        stamp: { word: 'waiting', time: '25m' },
        itemKey: 'question:question-1',
        tone: 'ochre',
      }),
    ]);
  });

  it('places a later request after the work ahead of it in its own job queue', () => {
    const data = snapshot({
      cards: [card('acme', { company: 'Acme Robotics' }), card('quill', { company: 'Quill' })],
      runs: [run('run-acme', { cardId: 'acme', purpose: 'application-draft' })],
      queue: {
        concurrency: 5,
        active: 1,
        background: 0,
        queues: [
          queue('job:acme', {
            state: 'running',
            runs: [run('run-acme', { cardId: 'acme', purpose: 'application-draft' })],
            requests: [
              request('review-acme', {
                boardAction: 'review',
                deliveries: [delivery('reviewer', 'queued')],
              }),
            ],
          }),
          queue('job:quill', {
            requests: [
              request('fit-quill', {
                boardAction: 'fit',
                deliveries: [delivery('scout', 'queued')],
              }),
              request('draft-quill', {
                boardAction: 'draft',
                deliveries: [delivery('writer', 'queued')],
              }),
            ],
          }),
        ],
      },
    });
    const rows = lens(data);
    expect(row(rows, 'reviewer').items).toMatchObject([
      { state: 'queued', subject: 'Acme Robotics', action: 'Review packet' },
    ]);
    expect((row(rows, 'reviewer').items[0] as LensEntry).detail).toBe('After Drafting the packet');
    // Writer also drafts Acme Robotics; its later request on Quill waits behind Scout's fit there.
    expect(row(rows, 'writer').items).toMatchObject([
      { state: 'running', subject: 'Acme Robotics' },
      { state: 'queued', action: 'Draft application', detail: 'After Evaluate fit' },
    ]);
    expect(row(rows, 'scout').items).toMatchObject([
      { state: 'queued', detail: 'Starting in a free work slot', position: undefined },
    ]);
  });

  it('shows a queued crew follow-up with whose it is', () => {
    const parent = run('run-review', { roleId: 'reviewer', status: 'completed' });
    const data = snapshot({
      cards: [card('globex', { company: 'Globex' })],
      runs: [parent],
      tasks: [task('task-1', { parentRunId: 'run-review', cardId: 'globex' })],
      queue: {
        concurrency: 5,
        active: 1,
        background: 0,
        queues: [
          queue('job:globex', {
            tasks: [task('task-1', { parentRunId: 'run-review', cardId: 'globex' })],
          }),
        ],
      },
    });
    expect(row(lens(data), 'writer').items).toMatchObject([
      {
        key: 'task:task-1',
        state: 'queued',
        action: 'Follow-up for Reviewer',
        followUpFor: 'Reviewer',
        detail: 'Runs before the next request in its queue',
        stamp: { word: 'queued', time: '20m' },
      },
    ]);
  });

  it('holds work paused by the user, blocked or behind another agent’s question, with no duration', () => {
    const data = snapshot({
      cards: [
        card('pine', { company: 'Pine' }),
        card('birch', { company: 'Birch' }),
        card('umbra', { company: 'Umbra Health', state: 'drafting' }),
      ],
      userInputs: [question('question-1')],
      queue: {
        concurrency: 5,
        active: 0,
        background: 0,
        queues: [
          waiting('pine', 'reviewer', {
            state: 'paused',
            paused: true,
            pauseKind: 'user',
            reason: 'Paused by you.',
          }),
          waiting('birch', 'reviewer', {
            state: 'blocked',
            reason: 'Install the assigned runtime in Settings.',
          }),
          queue('job:umbra', {
            state: 'waiting',
            requests: [
              request('draft-umbra', { deliveries: [delivery('writer', 'waiting', 'run-ask')] }),
              request('review-umbra', {
                boardAction: 'review',
                deliveries: [delivery('reviewer', 'queued')],
              }),
            ],
          }),
        ],
      },
    });
    const [group] = groups(row(lens(data), 'reviewer'));
    expect(group).toMatchObject({
      state: 'held',
      tone: 'ochre',
      detail: 'All 3 are on hold in their own job queues',
      stamp: { word: 'on hold' },
    });
    expect(group!.entries).toMatchObject([
      { subject: 'Pine', tone: undefined, detail: 'Paused by you', stamp: { word: 'on hold' } },
      {
        subject: 'Birch',
        tone: 'ochre',
        detail: 'Install the assigned runtime in Settings.',
        itemKey: 'blocked:job:birch',
      },
      {
        subject: 'Umbra Health',
        tone: 'ochre',
        detail: 'Paused until you answer Writer’s question · slot released',
        itemKey: 'question:question-1',
      },
    ]);
    expect(group!.entries.every((entry) => stampText(entry.stamp) === 'on hold')).toBe(true);
  });

  it('shows failed work rose with its error and the time it stopped, linked to its Needs you item', () => {
    const data = cast({
      runs: [
        ...cast().runs,
        run('run-corvid', {
          cardId: 'corvid',
          roleId: 'scout',
          status: 'failed',
          finishedAt: ago(50),
        }),
      ],
    });
    data.queue!.queues[5]!.requests[0]!.deliveries[0]!.runId = 'run-corvid';
    const failed = singles(row(lens(data), 'scout')).find((entry) => entry.state === 'failed');
    expect(failed).toMatchObject({
      subject: 'Corvid',
      tone: 'rose',
      action: 'Evaluate fit',
      detail: 'Scout stopped.',
      stamp: { word: 'failed', time: sinceLabel(Date.parse(ago(50)), now) },
      itemKey: 'failure:job:corvid',
    });
  });

  it('says plain "failed" for a request that never ran: when it was queued is not when it failed', () => {
    const failed = singles(row(lens(cast()), 'scout')).find((entry) => entry.state === 'failed');
    expect(failed?.stamp).toEqual({ word: 'failed' });
  });

  it('colours a failed follow-up by its queue: ochre once a restart interrupted it, rose when it failed', () => {
    const lane = (pauseKind: 'failed' | 'interrupted') =>
      snapshot({
        cards: [card('globex', { company: 'Globex' })],
        runs: [
          run('run-review', { roleId: 'reviewer', status: 'completed' }),
          run('run-fix', { cardId: 'globex', status: 'failed', finishedAt: ago(30) }),
        ],
        queue: {
          concurrency: 5,
          active: 0,
          background: 0,
          queues: [
            queue('job:globex', {
              state: 'paused',
              paused: true,
              pauseKind,
              tasks: [
                task('task-1', {
                  parentRunId: 'run-review',
                  cardId: 'globex',
                  status: 'failed',
                  runId: 'run-fix',
                  error: 'Writer stopped before finishing.',
                }),
              ],
            }),
          ],
        },
      });
    expect(row(lens(lane('interrupted')), 'writer').items).toMatchObject([
      {
        state: 'failed',
        tone: 'ochre',
        detail: 'Interrupted when Pitchcrew stopped',
        stamp: { word: 'interrupted' },
        followUpFor: 'Reviewer',
        itemKey: 'failure:job:globex',
      },
    ]);
    expect(row(lens(lane('failed')), 'writer').items).toMatchObject([
      {
        state: 'failed',
        tone: 'rose',
        detail: 'Writer stopped before finishing.',
        stamp: { word: 'failed', time: sinceLabel(Date.parse(ago(30)), now) },
      },
    ]);
    expect(row(lens(lane('interrupted')), 'writer').pebble).toBe('ochre');
  });

  it('shows a request interrupted by a restart as stopped work waiting for Retry or Skip', () => {
    const data = snapshot({
      cards: [card('pine', { company: 'Pine' })],
      queue: {
        concurrency: 5,
        active: 0,
        background: 0,
        queues: [
          queue('job:pine', {
            state: 'paused',
            paused: true,
            pauseKind: 'interrupted',
            requests: [
              request('draft-pine', {
                boardAction: 'draft',
                deliveries: [delivery('writer', 'paused', 'run-gone')],
              }),
            ],
          }),
        ],
      },
    });
    expect(row(lens(data), 'writer').items).toMatchObject([
      {
        state: 'failed',
        tone: 'ochre',
        stamp: { word: 'interrupted' },
        action: 'Draft application',
      },
    ]);
  });
});

describe('lanes that start nothing new while a run in them still executes', () => {
  /** Acme's lane runs Writer's draft, with Reviewer's request queued behind it. */
  const acme = (fields: Partial<WorkQueueView> = {}, extra: Partial<Snapshot> = {}) => {
    const draft = run('run-acme', { cardId: 'acme', purpose: 'application-draft' });
    return snapshot({
      cards: [card('acme', { company: 'Acme Robotics', state: 'drafting' })],
      runs: [draft],
      queue: {
        concurrency: 5,
        active: 1,
        background: 0,
        queues: [
          queue('job:acme', {
            state: 'running',
            runs: [draft],
            requests: [
              request('review-acme', {
                boardAction: 'review',
                deliveries: [delivery('reviewer', 'queued')],
              }),
            ],
            ...fields,
          }),
        ],
      },
      ...extra,
    });
  };
  const reviewerEntry = (data: Snapshot) => row(lens(data), 'reviewer').items[0] as LensEntry;

  it('holds later work in a lane the user paused while its run goes on, as Home says', () => {
    const data = acme({ paused: true, pauseKind: 'user', reason: 'Paused by you.' });
    expect(reviewerEntry(data)).toMatchObject({
      state: 'held',
      tone: undefined,
      detail: 'Paused by you',
      stamp: { word: 'on hold' },
    });
    // The run itself keeps going, and keeps its own queue's menu.
    expect(row(lens(data), 'writer').items).toMatchObject([
      { state: 'running', queue: expect.objectContaining({ id: 'job:acme' }) },
    ]);
  });
});

describe('holds that wait on the user', () => {
  it('makes a queue behind a promoted brief an ask of its agent, linked to the brief, taking no place', () => {
    const data = snapshot({
      cards: [
        card('quill', {
          company: 'Quill Studio',
          state: 'shortlisted',
          applicationContext: brief(),
        }),
        card('pine', { company: 'Pine' }),
      ],
      queue: {
        concurrency: 1,
        active: 1,
        background: 0,
        queues: [
          queue('job:quill', {
            requests: [
              request('draft-quill', {
                boardAction: 'draft',
                deliveries: [delivery('writer', 'queued')],
              }),
            ],
          }),
          waiting('pine'),
        ],
      },
    });
    const rows = lens(data);
    expect(row(rows, 'writer').items).toEqual([
      expect.objectContaining({
        state: 'asks',
        tone: 'ochre',
        subject: 'Quill Studio',
        action: 'Draft application',
        detail: 'Confirm the job brief first',
        itemKey: 'brief:quill',
      }),
    ]);
    // The queue behind the brief takes no place, so Pine is next in line.
    expect(row(rows, 'scout').items).toMatchObject([
      { position: 1, detail: 'Next in line for a free work slot' },
    ]);
  });

  it('makes a queue held for an unverified submission an ask, linked to the verify item', () => {
    const data = snapshot({
      cards: [
        card('fathom', {
          company: 'Fathom',
          state: 'submitted',
          submissionAttempts: [attempt('attempt-1', 'fathom')],
        }),
      ],
      queue: {
        concurrency: 5,
        active: 0,
        background: 0,
        queues: [
          waiting('fathom', 'scout', {
            state: 'blocked',
            reason: 'Verify the previous submission outcome first.',
          }),
        ],
      },
    });
    expect(row(lens(data), 'scout').items).toMatchObject([
      { state: 'asks', detail: 'Verify the submission first', itemKey: 'verify:attempt-1' },
    ]);
  });
});

describe('work its own agent cannot start', () => {
  /** Scout on Codex instead of Demo, in a cast that lists `runtimes`. */
  const onCodex = (fields: Partial<Snapshot>) => {
    const data = cast(fields);
    return {
      ...data,
      roles: data.roles.map((role) =>
        role.id === 'scout' ? { ...role, runtime: 'codex' as const } : role,
      ),
    };
  };

  it('holds a paused agent’s queued work for you, with no place in line for a free work slot', () => {
    const data = cast({
      roles: roles.map((role) => (role.id === 'scout' ? { ...role, enabled: false } : role)),
    });
    const scout = row(lens(data), 'scout');
    // Every slot is busy, but a free one would not start this work: the server holds it instead.
    expect(scout.meta).toBe('Paused · Demo · Scripted');
    expect(groups(scout)).toMatchObject([
      {
        state: 'held',
        tone: 'ochre',
        names: 'Northwind, Kestrel AI, Tidepool',
        detail: 'All 3 start after you resume Scout in Crew',
        stamp: { word: 'on hold' },
      },
    ]);
    expect(groups(scout)[0]!.entries.map((entry) => [entry.detail, entry.position])).toEqual([
      ['Starts after you resume Scout in Crew', undefined],
      ['Starts after you resume Scout in Crew', undefined],
      ['Starts after you resume Scout in Crew', undefined],
    ]);
    expect(entries(scout).filter((entry) => /work slot|not for Scout/.test(entry.detail))).toEqual(
      [],
    );
    // The pebble stays on the agent's own work: its failure, not the hold.
    expect(scout.pebble).toBe('rose');
  });

  it('holds work whose runtime is not installed or waits for sign-in, as the roster says', () => {
    const missing = row(
      lens(onCodex({ runtimes: [runtime('demo'), runtime('codex', false)] })),
      'scout',
    );
    expect(missing.meta).toBe('Runtime unavailable · Codex · CLI default');
    expect(groups(missing)[0]?.detail).toBe('All 3 start once you install Codex in Settings');
    const signedOut = onCodex({
      runtimes: [runtime('demo'), runtime('codex')],
      runtimeMaintenance: {
        enabled: true,
        automatic: false,
        checking: false,
        nextCheckAt: null,
        updates: [],
        authentication: [
          {
            runtime: 'codex',
            model: '',
            result: { status: 'missing', detail: '', checkedAt: ago(2), instructions: '' },
          },
        ],
      },
    });
    const scout = row(lens(signedOut), 'scout');
    expect(scout.meta).toBe('Needs sign-in · Codex · CLI default');
    expect(entries(scout).find((entry) => entry.subject === 'Northwind')?.detail).toBe(
      'Starts once you sign in to Codex in Settings',
    );
    // An agent that can start keeps its place in line.
    expect(
      row(lens(onCodex({ runtimes: [runtime('demo'), runtime('codex')] })), 'scout').meta,
    ).toBe('Codex · CLI default');
  });

  it('holds every agent of a request one of them cannot start, as the server holds it whole', () => {
    const group = queue('conversation:t-group', {
      threadId: 't-group',
      requests: [
        request('both', {
          threadId: 't-group',
          content: 'Compare notes on the portfolio',
          deliveries: [delivery('writer', 'queued'), delivery('reviewer', 'queued')],
        }),
      ],
    });
    const data = snapshot({
      roles: roles.map((role) => (role.id === 'reviewer' ? { ...role, enabled: false } : role)),
      conversations: [{ id: 't-group', title: 'Portfolio' } as unknown as Conversation],
      queue: { concurrency: 1, active: 1, background: 0, queues: [group] },
    });
    const rows = lens(data);
    for (const roleId of ['writer', 'reviewer'])
      expect(entries(row(rows, roleId))).toMatchObject([
        { state: 'held', tone: 'ochre', detail: 'Starts after you resume Reviewer in Crew' },
      ]);
  });

  it('reads a conversation’s own runtime for its requests, and the agent’s for board actions', () => {
    // Writer runs on Demo, but this conversation chose Codex for it, which is not installed.
    const ask = request('ask-pine', {
      threadId: 't-pine',
      content: 'Tighten the summary',
      deliveries: [delivery('writer', 'queued')],
    });
    const data = (head: typeof ask) =>
      snapshot({
        runtimes: [runtime('demo'), runtime('codex', false)],
        cards: [card('pine', { company: 'Pine' })],
        conversations: [
          {
            id: 't-pine',
            configurations: { writer: { runtime: 'codex' } },
          } as unknown as Conversation,
        ],
        queue: {
          concurrency: 1,
          active: 1,
          background: 0,
          queues: [queue('job:pine', { threadId: 't-pine', requests: [head] })],
        },
      });
    expect(entries(row(lens(data(ask)), 'writer'))).toMatchObject([
      { state: 'held', tone: 'ochre', detail: 'Starts once you install Codex in Settings' },
    ]);
    expect(entries(row(lens(data({ ...ask, boardAction: 'draft' })), 'writer'))).toMatchObject([
      { state: 'queued', detail: 'Next in line for a free work slot', position: 1 },
    ]);
  });
});

describe('rows', () => {
  it('holds a later request behind a failure in rose, and the pebble shows that failure', () => {
    const data = cast();
    data.queue!.queues[5]!.requests.push(
      request('salary-corvid', {
        content: 'Check the salary band',
        deliveries: [delivery('scout', 'queued')],
      }),
    );
    const scout = row(lens(data), 'scout');
    expect(singles(scout).find((entry) => entry.state === 'held')).toMatchObject({
      subject: 'Corvid',
      tone: 'rose',
      detail: 'Scout’s fit evaluation stopped before finishing. Retry or skip this request.',
      itemKey: 'failure:job:corvid',
    });
    expect(scout.pebble).toBe('rose');
  });

  it('never makes a proposal, update or other change an entry; CrewWaiting lists those', () => {
    const rows = [...lens(everyKind()), ...lens(cast())];
    const keys = rows.flatMap((item) => entries(item).map((entry) => entry.itemKey ?? ''));
    expect(
      keys.filter((key) =>
        /^(role-proposal|skill-proposal|instruction-update|skill-update|writing-suggestion|profile-proposal|tracking|packet|export|connection|profile-recovery):/.test(
          key,
        ),
      ),
    ).toEqual([]);
    const writer = row(lens(everyKind()), 'writer');
    expect(entries(writer).map((entry) => entry.itemKey)).toEqual([
      'question:question-1',
      'blocked:conversation:t-prep',
    ]);
  });
});
