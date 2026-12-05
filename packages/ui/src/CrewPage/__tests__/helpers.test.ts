import { describe, expect, it } from 'vitest';
import type { Role, Run, Snapshot } from '@pitchcrew/core';
import {
  alsoWorking,
  crewExecuting,
  crewRoster,
  crewStatus,
  pendingProposals,
  runtimeLine,
} from '../helpers.ts';

const role = (id: string, patch: Record<string, unknown> = {}) =>
  ({
    id,
    name: id[0].toUpperCase() + id.slice(1),
    description: 'Fictional responsibility.',
    instructions: '',
    runtime: 'codex',
    model: 'gpt-fictional',
    enabled: true,
    capabilities: {},
    ...patch,
  }) as unknown as Role;
const now = Date.parse('2026-11-01T12:00:00');
const run = (patch: Partial<Run>) =>
  ({
    id: 'run-1',
    roleId: 'writer',
    runtime: 'codex',
    status: 'completed',
    message: '',
    cardId: 'card-1',
    startedAt: '2026-11-01T09:00:00',
    finishedAt: '2026-11-01T09:10:00',
    threadId: 'thread-1',
    ...patch,
  }) as Run;
const base = {
  roles: [],
  runs: [],
  cards: [{ id: 'card-1', company: 'Northstar' }],
  conversations: [{ id: 'thread-2', title: 'Fictional planning' }],
  runtimes: [
    { id: 'codex', available: true, models: [{ value: 'gpt-fictional', label: 'GPT Fictional' }] },
  ],
  connectors: [],
  userInputs: [],
  computerApprovals: [],
  proposals: [],
  skillProposals: [],
} as unknown as Snapshot;

describe('crew roster', () => {
  it('orders seeded roles by seat, then custom roles in saved order, without retired ones', () => {
    const roles = [
      role('helper'),
      role('documenter'),
      role('scout'),
      role('old', { retiredAt: '2026-10-01T00:00:00Z' }),
      role('other'),
      role('writer'),
    ];
    expect(crewRoster(roles).map((item) => item.id)).toEqual([
      'scout',
      'writer',
      'documenter',
      'helper',
      'other',
    ]);
  });
});

describe('crew status', () => {
  it('puts a pending question ahead of idle and pause states', () => {
    const data = {
      ...base,
      userInputs: [
        {
          roleId: 'writer',
          status: 'pending',
          cardId: null,
          threadId: 'thread-2',
          createdAt: '2026-11-01T11:50:00',
        },
      ],
    } as unknown as Snapshot;
    expect(crewStatus(role('writer', { enabled: false }), data, now)).toEqual({
      kind: 'waiting',
      subject: 'Fictional planning',
      threadId: 'thread-2',
      since: '2026-11-01T11:50:00',
      alsoRunning: 0,
      busy: false,
    });
  });
  it('says paused, unavailable or needs sign-in with the setup that fixes it', () => {
    const gmail = role('tracker', { enabled: false, capabilities: { gmail: true } });
    expect(crewStatus(gmail, base, now)).toEqual({
      kind: 'paused',
      cause: { text: 'Connect Google for Gmail.', section: 'accounts' },
      busy: false,
    });
    expect(crewStatus(role('scout', { enabled: false }), base, now)).toEqual({
      kind: 'paused',
      busy: false,
    });
    const missing = { ...base, runtimes: [{ id: 'codex', available: false, models: [] }] };
    expect(crewStatus(role('scout'), missing as unknown as Snapshot, now).kind).toBe('unavailable');
    const signedOut = {
      ...base,
      runtimeMaintenance: {
        authentication: [
          { runtime: 'codex', model: 'gpt-fictional', result: { status: 'missing' } },
        ],
      },
    } as unknown as Snapshot;
    expect(crewStatus(role('scout'), signedOut, now).kind).toBe('signin');
    const retired = role('scout', { runtime: 'gemini-cli' as unknown as Role['runtime'] });
    expect(crewStatus(retired, base, now)).toEqual({
      kind: 'unavailable',
      runtime: 'gemini-cli',
      runtimeName: 'Gemini CLI',
      retired: true,
      replacement: 'antigravity-cli',
      busy: false,
    });
    expect(runtimeLine(retired, base)).toBe('Gemini CLI · gpt-fictional');
  });
  const live = (patch: Partial<Run> = {}) =>
    run({ status: 'running', finishedAt: null, startedAt: '2026-11-01T11:54:00', ...patch });
  const approval = (patch: Record<string, unknown> = {}) => ({
    id: 'approval-1',
    runId: 'run-1',
    roleId: 'writer',
    cardId: 'card-1',
    status: 'pending',
    createdAt: '2026-11-01T11:58:00',
    ...patch,
  });
  it('reports a question first even while the agent runs other work', () => {
    const data = {
      ...base,
      runs: [live()],
      userInputs: [
        {
          roleId: 'writer',
          status: 'pending',
          cardId: null,
          threadId: 'thread-2',
          createdAt: '2026-11-01T11:59:00',
        },
      ],
    } as unknown as Snapshot;
    const status = crewStatus(role('writer'), data, now);
    expect(status).toEqual({
      kind: 'waiting',
      subject: 'Fictional planning',
      threadId: 'thread-2',
      since: '2026-11-01T11:59:00',
      alsoRunning: 1,
      also: 'Northstar',
      busy: true,
    });
    expect(alsoWorking(status)).toBe('Also working on Northstar');
    expect(crewExecuting(status)).toBe(true);
  });
  it('reports a browser request waiting on one of its live runs before plain work', () => {
    const data = {
      ...base,
      runs: [live()],
      computerApprovals: [approval()],
    } as unknown as Snapshot;
    const status = crewStatus(role('writer'), data, now);
    expect(status).toMatchObject({
      kind: 'approving',
      approvalId: 'approval-1',
      subject: 'Northstar',
      since: '2026-11-01T11:58:00',
      alsoRunning: 0,
      busy: true,
    });
    expect(status.kind === 'approving' && status.run.id).toBe('run-1');
    // The run holds its slot but waits on the user, so the pebble stays still.
    expect(crewExecuting(status)).toBe(false);
    expect(alsoWorking(status)).toBe('');
  });
  it('ignores approved and automatic browser records: they never wait on the user', () => {
    const data = {
      ...base,
      runs: [live()],
      computerApprovals: [approval({ automatic: true }), approval({ id: 'b', status: 'approved' })],
    } as unknown as Snapshot;
    expect(crewStatus(role('writer'), data, now).kind).toBe('working');
  });
  it('counts every live run, newest first, and names the one other job', () => {
    const data = {
      ...base,
      cards: [...base.cards, { id: 'card-2', company: 'Globex' }],
      runs: [live({ id: 'run-2', cardId: 'card-2' }), live()],
    } as unknown as Snapshot;
    const status = crewStatus(role('writer'), data, now);
    expect(status).toMatchObject({
      kind: 'working',
      subject: 'Globex',
      more: 1,
      also: 'Northstar',
    });
    expect(alsoWorking(status)).toBe('Also working on Northstar');
    const three = { ...data, runs: [...data.runs, live({ id: 'run-3' })] } as Snapshot;
    expect(alsoWorking(crewStatus(role('writer'), three, now))).toBe('Also working on 2 more jobs');
  });
  it('calls an agent holding only a review seat idle but busy, so Pause waits for it', () => {
    const data = {
      ...base,
      runs: [live({ id: 'seat', reviewSeatReservation: true })],
    } as unknown as Snapshot;
    expect(crewStatus(role('writer'), data, now)).toMatchObject({ kind: 'idle', busy: true });
  });
});

describe('waiting on you', () => {
  it('lists only pending role and skill proposals with the chat that holds them', () => {
    const data = {
      ...base,
      proposals: [
        {
          id: 'p1',
          roleId: 'writer',
          sourceRoleId: 'pipeline-coach',
          reason: 'R',
          status: 'pending',
        },
        { id: 'p2', roleId: 'writer', reason: 'Done', status: 'applied' },
      ],
      skillProposals: [
        {
          id: 's1',
          roleId: 'reviewer',
          threadId: 'crew',
          reason: 'S',
          status: 'pending',
          skill: { name: 'Openings' },
        },
      ],
    } as unknown as Snapshot;
    expect(pendingProposals(data)).toEqual([
      {
        id: 'p1',
        kind: 'role',
        roleId: 'pipeline-coach',
        targetId: 'writer',
        reason: 'R',
        thread: 'writer',
      },
      {
        id: 's1',
        kind: 'skill',
        roleId: 'reviewer',
        targetId: 'Openings',
        reason: 'S',
        thread: 'crew',
      },
    ]);
  });
});
