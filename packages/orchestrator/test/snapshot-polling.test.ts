import type { ChatMessage, Run, Snapshot } from '@pitchcrew/core';
import { setCardWeight } from '@pitchcrew/board';
import {
  applyWorkspaceDelta,
  workspaceDeltaHeader,
  type WorkspaceDelta,
} from '@pitchcrew/core/workspace-delta';
import Fastify from 'fastify';
import Database from 'better-sqlite3';
import { mkdtemp, mkdir, rm, writeFile, unlink, rename, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCrewContext } from '../src/crew/context.ts';
import { noteRevisions } from '../src/crew/note-revision.ts';
import { snapshotRevision } from '../src/crew/snapshot-revision.ts';
import { registerSnapshot } from '../src/http/snapshot.ts';
import { workspaceDelta } from '../src/http/workspace-delta.ts';
import { Board, workspaceMessages } from '@pitchcrew/board';
import type {
  AgentTask,
  Approval,
  Card,
  ChatRequest,
  Conversation,
  UserInputRequest,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import {
  cachedWorkspaceCards,
  cachedWorkspaceChatRequests,
  cachedWorkspaceMessages,
  cachedWorkspaceTasks,
  cachedWorkspaceUserInputs,
} from '../src/crew/workspace-sections.ts';
import {
  workspaceCards,
  workspaceChatRequests,
  workspaceRuns,
  workspaceTasks,
  workspaceUserInputs,
} from '../src/crew/workspace-projection.ts';
import { workspaceApprovals } from '../src/crew/workspace-approvals.ts';
import { checkpointActivity } from '../src/crew/chat-activity-checkpoints.ts';
import { schedulerCheck } from '../src/crew/routines/scheduler.ts';

let directory: string;
let context: ReturnType<typeof createCrewContext>;
let app: ReturnType<typeof Fastify>;
let snapshot: ReturnType<
  typeof vi.fn<(options?: Parameters<typeof context.snapshot>[0]) => Promise<Snapshot>>
>;
const message: ChatMessage = {
  id: 'fixture',
  threadId: 'scout',
  from: 'scout',
  to: 'user',
  content: 'Fictional reply',
  cardId: null,
  runId: null,
  createdAt: '',
};
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pitchcrew-snapshot-test-'));
  await mkdir(join(directory, 'profile'));
  context = createCrewContext(directory, 'http://127.0.0.1:15040', '/fictional/mcp.ts', true);
  await context.snapshot(); // Finish legacy-conversation migration before capturing validators.
  snapshot = vi.fn((options?: Parameters<typeof context.snapshot>[0]) => context.snapshot(options));
  app = Fastify();
  registerSnapshot(app, {
    snapshot,
    snapshotRevision: (options) => snapshotRevision(context, options),
  });
});
afterEach(async () => {
  await app.close();
  context.board.close();
  await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});
const get = (etag?: string) =>
  app.inject({
    method: 'GET',
    url: '/api/snapshot',
    headers: etag ? { 'if-none-match': etag } : {},
  });

const getDelta = (etag?: string, server = app, live = false) =>
  server.inject({
    url: `/api/snapshot?view=workspace${live ? '&live=1' : ''}`,
    headers: { [workspaceDeltaHeader]: '1', ...(etag ? { 'if-none-match': etag } : {}) },
  });
const liveRun = {
  id: 'live-run',
  mode: 'chat',
  status: 'running',
  roleId: 'scout',
  cardId: null,
  threadId: 'scout',
  runtime: 'demo',
  model: 'demo',
  message: '',
  startedAt: '',
  finishedAt: null,
} as Run;
const revisions = async () => [
  await snapshotRevision(context, { live: false }),
  await snapshotRevision(context),
];

it('sends changed workspace fields and event rows and falls back after a daemon restart', async () => {
  const card = context.board.createCard({
    company: 'Fictional employer',
    title: 'Designer',
    description: '',
    url: '',
    salary: '',
    location: '',
    tags: [],
  });
  await writeFile(join(directory, 'profile', 'fictional.md'), 'Unchanged profile '.repeat(12_000));
  snapshot.mockImplementation(() => context.snapshot({ workspace: true }));
  const initial = await getDelta();
  const base = initial.json() as Snapshot;
  const etag = String(initial.headers.etag);
  expect(base.workspace).toBe(true);
  expect((await getDelta(etag)).statusCode).toBe(304);
  expect(snapshot).toHaveBeenCalledOnce();

  setCardWeight(context.board, card.id, { weight: 1 });
  const response = await getDelta(etag);
  const delta = response.json() as WorkspaceDelta;
  expect(delta).toMatchObject({ kind: 'workspace-delta', base: etag });
  expect(response.body).not.toContain('Unchanged profile');
  expect(response.body.length).toBeLessThan(5000);
  const legacy = await app.inject({ url: '/api/snapshot?view=workspace' });
  expect(applyWorkspaceDelta(base, delta)).toEqual(legacy.json());
  const legacyAfterSave = await app.inject({
    url: '/api/snapshot?view=workspace',
    headers: { 'if-none-match': etag },
  });
  expect(legacyAfterSave.json()).toEqual(legacy.json());
  await using restarted = Fastify();
  registerSnapshot(restarted, { snapshot, snapshotRevision: () => snapshotRevision(context) });
  const afterRestart = await getDelta(String(response.headers.etag), restarted);
  expect(afterRestart.statusCode).toBe(200);
  expect(afterRestart.headers.etag).not.toBe(response.headers.etag);
  expect(afterRestart.json()).toEqual(legacy.json());
  expect((await getDelta(String(afterRestart.headers.etag), restarted)).statusCode).toBe(304);
  expect((await getDelta(String(response.headers.etag))).statusCode).toBe(304);
});

it('reconstructs the exact wire snapshot across a seeded sequence of random edits', async () => {
  let seed = 0x70697463;
  const random = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  };
  const shuffle = <T>(rows: T[]) => {
    for (let i = rows.length - 1; i > 0; i -= 1) {
      const j = random(i + 1);
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    return rows;
  };
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let projection = await context.snapshot({ workspace: true });
  const profile = new Map<string, string>();
  const events = new Map<number, Snapshot['events'][number]>();
  let base = wire(projection);
  for (let i = 0; i < 200; i += 1) {
    const name = `fictional-${random(16)}.md`;
    if (random(4) === 0) profile.delete(name);
    else profile.set(name, `Fictional note ${random(500)}`);
    if (events.size && random(3) === 0) events.delete([...events.keys()][random(events.size)]);
    else
      events.set(i, {
        id: i,
        version: 1,
        kind: 'message',
        entityId: message.id,
        actor: 'scout',
        message: 'Fictional note',
        createdAt: message.createdAt,
        data: message,
      });
    const paused = random(2) === 0;
    projection = {
      ...projection,
      profile: shuffle([...profile].map(([name, content]) => ({ name, content }))),
      events: shuffle([...events.values()]),
      queue: {
        concurrency: random(5) + 1,
        active: 0,
        background: 0,
        queues: [
          {
            id: 'conversation:scout',
            cardId: null,
            threadId: 'scout',
            order: 0,
            paused,
            pauseKind: paused ? 'limit' : undefined,
            limitThreadId: paused ? 'scout' : undefined,
            runtimeHold: paused ? { runtime: 'codex', roleId: 'scout' } : undefined,
            reason: paused ? 'Fictional limit' : '',
            updatedAt: '',
            title: 'Fictional queue',
            state: paused ? 'paused' : 'ready',
            tasks: [],
            runs: [],
            requests: [],
          },
        ],
      },
      connectors: projection.connectors.map((connector) => ({
        ...connector,
        services: Array.from({ length: random(4) }, () => `service-${random(6)}`),
      })),
    };
    const etag = `"fixture-${i}"`;
    const patch = wire(workspaceDelta(etag, base, projection));
    const reconstructed = applyWorkspaceDelta(base, patch);
    expect(reconstructed, `seeded edit ${i}`).toStrictEqual(wire(projection));
    expect(patch.base).toBe(etag);
    base = reconstructed;
  }
  expect(wire(workspaceDelta('"same"', base, projection))).toEqual({
    kind: 'workspace-delta',
    base: '"same"',
  });
});

it('patches inserts, deletions, ordering and nested fields and recovers an evicted base', async () => {
  const body = await context.snapshot({ workspace: true });
  let revision = 0;
  const profile = (name: string, content = 'Fictional') => ({ name, content });
  const before = { ...body, profile: [profile('a.md'), profile('b.md'), profile('c.md')] };
  let projection = before;
  await app.close();
  app = Fastify();
  registerSnapshot(app, {
    snapshot: async () => projection,
    snapshotRevision: async () => String(revision),
  });
  const original = await getDelta();
  const base = String(original.headers.etag);
  const { onboarding: _onboarding, ...withoutOnboarding } = before;
  projection = {
    ...withoutOnboarding,
    profile: [profile('c.md'), profile('new.md'), profile('a.md', 'Updated fictional note')],
  };
  revision += 1;
  const patch = await getDelta(base);
  expect(applyWorkspaceDelta(original.json(), patch.json())).toEqual(
    JSON.parse(JSON.stringify(projection)),
  );
  for (let i = 0; i < 4; i += 1) {
    revision += 1;
    projection = { ...projection, demoAvailable: i % 2 === 0 };
    await getDelta();
  }
  expect((await getDelta(base)).json()).toEqual(JSON.parse(JSON.stringify(projection)));
});

it('never reuses a version across a mutation that crossed an asynchronous projection read', async () => {
  const original = await getDelta();
  context.board.record('message', message, 'scout', 'Fictional reply');
  snapshot.mockImplementationOnce(async () => {
    const data = await context.snapshot();
    context.onboarding.save({ version: 1, status: 'completed', step: 1 });
    return data;
  });
  const raced = await getDelta(String(original.headers.etag));
  const recovered = await getDelta(String(raced.headers.etag));
  const partial = applyWorkspaceDelta(original.json(), raced.json());
  expect(partial.onboarding?.status).not.toBe('completed');
  expect(recovered.statusCode).toBe(200);
  expect(applyWorkspaceDelta(partial, recovered.json()).onboarding?.status).toBe('completed');
});

it('patches runtime status when a usage limit expires without a board write', async () => {
  const resetTime = Date.parse('2030-01-01T00:00:00.000Z');
  const now = vi.spyOn(context.runtimeMaintenance.host, 'now').mockReturnValue(resetTime - 1);
  context.runtimes = [
    {
      id: 'codex',
      available: true,
      version: 'fixture',
      detail: '',
      models: [],
      modelSource: 'fallback',
      modelDetail: '',
    },
  ];
  context.runtimeMaintenance.holdLimit({
    runtime: 'codex',
    resetAt: new Date(resetTime).toISOString(),
    detail: 'Fictional usage limit',
  });
  const initial = await getDelta();
  const initialSnapshot = initial.json() as Snapshot;
  expect(initialSnapshot.runtimes[0].usageLimit).toBeDefined();
  now.mockReturnValue(resetTime);
  const expired = await getDelta(String(initial.headers.etag));
  expect(expired.statusCode).toBe(200);
  const reconstructed = applyWorkspaceDelta(initialSnapshot, expired.json());
  expect(reconstructed.runtimes[0]).not.toHaveProperty('usageLimit');
  expect(reconstructed).toStrictEqual((await getDelta()).json());
});

it('returns a full initial/default snapshot and skips all projection reads and serialization for unchanged polls', async () => {
  context.board.record(
    'message',
    { ...message, content: 'x'.repeat(100_000) },
    'scout',
    'Fictional answer',
  );
  const initial = await get();
  expect(initial.statusCode).toBe(200);
  expect(initial.json().messages[0].content).toHaveLength(100_000);
  expect(initial.headers['cache-control']).toBe('private, no-store');
  const list = vi.spyOn(context.board, 'list');
  const events = vi.spyOn(context.board, 'events');
  snapshot.mockClear();
  const unchanged = await get(String(initial.headers.etag));
  expect(unchanged.statusCode).toBe(304);
  expect(unchanged.body).toBe('');
  expect(snapshot).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
  expect(events).not.toHaveBeenCalled();
  expect((await get()).json().messages).toEqual(initial.json().messages);
  expect(snapshot).toHaveBeenCalledTimes(1);
});

it('invalidates source-only rule formatting changes without changing the rules', async () => {
  const first = '{"version":1,"rules":[]}';
  context.packetRules.saveSource(first);
  const initial = await get();
  expect(initial.json().packetRules.source).toBe(first);
  const reformatted = '{\n  "version": 1,\n  "rules": []\n}\n';
  context.packetRules.saveSource(reformatted);
  const changed = await get(String(initial.headers.etag));
  expect(changed.statusCode).toBe(200);
  expect(changed.json().packetRules.source).toBe(reformatted);
  expect(changed.json().packetRules.rules).toEqual(initial.json().packetRules.rules);
  expect((await get(String(changed.headers.etag))).statusCode).toBe(304);
});

it('invalidates board changes from this connection and other SQLite connections', async () => {
  let result = await get();
  context.board.record('message', message, 'scout', 'Fictional answer');
  result = await get(String(result.headers.etag));
  expect(result.statusCode).toBe(200);
  const other = new Database(join(directory, 'pitchcrew.db'));
  try {
    other
      .prepare("UPDATE entities SET json = ? WHERE kind = 'message' AND id = ?")
      .run(JSON.stringify({ ...message, content: 'Externally updated' }), message.id);
  } finally {
    other.close();
  }
  result = await get(String(result.headers.etag));
  expect(result.statusCode).toBe(200);
  expect(result.json().messages[0].content).toBe('Externally updated');
});

it('observes every non-board input without depending on a board event', async () => {
  const run = {
    id: 'live-run',
    mode: 'chat',
    status: 'running',
    roleId: 'scout',
    cardId: null,
    threadId: 'scout',
    runtime: 'demo',
    model: 'demo',
    message: '',
    startedAt: '',
    finishedAt: null,
  } as Run;
  context.board.record('run', run, 'scout', 'Fictional run');
  const scout = context.board.get<import('@pitchcrew/core').Role>('role', 'scout');
  context.board.record(
    'role',
    {
      ...scout,
      instructions:
        'Evaluate the provided job against the profile. Explain the fit. Never invent jobs or qualifications.',
    },
    'system',
    'Fictional earlier shipped instructions',
  );
  const scoutRevision = context.board
    .defaultInstructionStatuses()
    .find((entry) => entry.roleId === 'scout')!.revision;
  const events = context.board.events().length;
  const changes: [string, () => unknown | Promise<unknown>, (data: Snapshot) => unknown][] = [
    [
      'onboarding',
      () => context.onboarding.save({ version: 1, status: 'completed', step: 1 }),
      (data) => expect(data.onboarding?.status).toBe('completed'),
    ],
    [
      'organization',
      () => context.profileOrganization.change({ action: 'create', path: 'Projects' }),
      (data) => expect(data.profileOrganization?.folders).toEqual(['Projects']),
    ],
    [
      'instruction dismissal',
      () => context.instructionUpdatePreferences.dismiss('scout', scoutRevision),
      (data) =>
        expect(data.instructionUpdates?.find((entry) => entry.roleId === 'scout')?.dismissed).toBe(
          true,
        ),
    ],
    [
      'packet rules',
      () => writeFile(join(directory, 'packet-rules.json'), 'invalid json'),
      (data) => expect(data.packetRules?.error).toContain('JSON'),
    ],
    [
      'runtime health',
      () => {
        context.runtimes = [
          {
            id: 'demo',
            available: true,
            version: 'fixture',
            detail: '',
            models: [],
            modelSource: 'none',
            modelDetail: '',
          },
        ];
      },
      (data) => expect(data.runtimes[0].available).toBe(true),
    ],
    [
      'model catalog',
      () => {
        context.runtimes[0].models = [{ value: 'fixture', label: 'Fixture' }];
      },
      (data) => expect(data.runtimes[0].models[0].value).toBe('fixture'),
    ],
    [
      'connector transition',
      () =>
        vi.spyOn(context.connectors, 'status').mockReturnValue([
          {
            id: 'github',
            connected: false,
            pending: true,
            account: '',
            services: [],
            configured: true,
            error: '',
          },
        ]),
      (data) => expect(data.connectors[0].pending).toBe(true),
    ],
    [
      'starter errors',
      () => {
        context.starterSkillErrors = [{ name: 'fixture', error: 'Offline fixture' }];
      },
      (data) => expect(data.starterSkillErrors).toHaveLength(1),
    ],
    [
      'stream token',
      () => context.streamingMessages.set('fixture', message),
      (data) => expect(data.streamingMessages).toEqual([message]),
    ],
    [
      'activity',
      () => context.runActivities.set(run.id, { entries: [], truncated: false }),
      (data) => expect(data.activityRuns).toHaveLength(1),
    ],
    [
      'activity truncation',
      () => {
        context.runActivities.get(run.id)!.truncated = true;
      },
      (data) => expect(data.activityRuns![0].activityTruncated).toBe(true),
    ],
    [
      'external note',
      () => writeFile(join(directory, 'profile', 'note.md'), 'Fictional note'),
      (data) => expect(data.profile[0].content).toBe('Fictional note'),
    ],
    [
      'same-size note edit',
      () => writeFile(join(directory, 'profile', 'note.md'), 'Different note'),
      (data) => expect(data.profile[0].content).toBe('Different note'),
    ],
    [
      'renamed note',
      () => rename(join(directory, 'profile', 'note.md'), join(directory, 'profile', 'other.md')),
      (data) => expect(data.profile[0].name).toBe('other.md'),
    ],
    [
      'removed note',
      () => unlink(join(directory, 'profile', 'other.md')),
      (data) => expect(data.profile).toEqual([]),
    ],
  ];
  let result = await get();
  for (const [name, change, verify] of changes) {
    await change();
    result = await get(String(result.headers.etag));
    expect(result.statusCode, name).toBe(200);
    verify(result.json());
    expect((await get(String(result.headers.etag))).statusCode, name).toBe(304);
  }
  expect(context.board.events()).toHaveLength(events);
});

it('leaves streaming and activity out of the workspace validator but not controllers', async () => {
  context.board.record('run', liveRun, 'scout', 'Fictional run');
  let [workspace, full] = await revisions();
  const changes: [string, () => void, boolean][] = [
    ['stream token', () => context.streamingMessages.set('fixture', message), false],
    [
      'activity',
      () => context.runActivities.set(liveRun.id, { entries: [], truncated: false }),
      false,
    ],
    ['controller', () => context.controllers.set(liveRun.id, new AbortController()), true],
    ['controller removed', () => context.controllers.delete(liveRun.id), true],
  ];
  for (const [name, change, both] of changes) {
    change();
    const [nextWorkspace, nextFull] = await revisions();
    expect(nextFull, name).not.toBe(full);
    if (both) expect(nextWorkspace, name).not.toBe(workspace);
    else expect(nextWorkspace, name).toBe(workspace);
    [workspace, full] = [nextWorkspace, nextFull];
  }
});

it('answers a connected client’s polls while a reply streams without rebuilding or a scheduler pass', async () => {
  context.board.record('run', liveRun, 'scout', 'Fictional run');
  const passes = vi.spyOn(context.runtimeMaintenance, 'pruneLimits');
  await schedulerCheck(context);
  const first = await getDelta();
  expect(first.statusCode).toBe(200);
  const builds = snapshot.mock.calls.length;
  for (const content of ['Fictional partial', 'Fictional partial reply']) {
    context.streamingMessages.set(liveRun.id, { ...message, content, runId: liveRun.id });
    context.runActivities.set(liveRun.id, { entries: [], truncated: false });
    expect((await getDelta(String(first.headers.etag))).statusCode).toBe(304);
    await schedulerCheck(context);
  }
  expect(snapshot.mock.calls.length).toBe(builds);
  expect(passes).toHaveBeenCalledTimes(1);
  const disconnected = await getDelta(String(first.headers.etag), app, true);
  expect(disconnected.statusCode).toBe(200);
  const polled = applyWorkspaceDelta(first.json(), disconnected.json());
  expect(polled.streamingMessages[0].content).toBe('Fictional partial reply');
  const read = await app.inject({ url: '/api/snapshot?view=workspace&live=1' });
  expect(read.json().streamingMessages[0].content).toBe('Fictional partial reply');
});

it('ignores activity checkpoint writes on the daemon connection in both validators', async () => {
  context.board.record('run', liveRun, 'scout', 'Fictional run');
  context.runActivities.set(liveRun.id, { entries: [], truncated: false });
  const before = await revisions();
  checkpointActivity(context, liveRun.id);
  const row = context.board.db
    .prepare('SELECT count(*) AS n FROM run_activity_checkpoints')
    .get() as { n: number };
  expect(row.n).toBe(1);
  expect(await revisions()).toEqual(before);
});

it('serves cached sections equal to uncached builds across random board edits on two connections', async () => {
  let seed = 0x73656374;
  const random = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  };
  const path = join(directory, 'pitchcrew.db');
  const ids = { cards: [] as string[], threads: ['scout'] as string[] };
  const now = '2030-01-01T00:00:00.000Z';
  const edits: ((board: Board) => void)[] = [
    (board) => {
      const card = board.createCard({
        company: `Fictional ${random(9)}`,
        title: 'Engineer',
        description: 'Fictional role',
        url: '',
        location: '',
        salary: '',
        tags: [],
      });
      ids.cards.push(card.id);
    },
    (board) => {
      const id = ids.cards[random(ids.cards.length)];
      if (id)
        board.record(
          'card',
          { ...board.get<Card>('card', id), title: `Retitled ${random(9)}` },
          'user',
          'Fixture',
        );
    },
    (board) => {
      const id = ids.cards.splice(random(ids.cards.length), 1)[0];
      if (id)
        board.record('card', { ...board.get<Card>('card', id), deletedAt: now }, 'user', 'Fixture');
    },
    (board) => {
      const id = randomUUID();
      board.record(
        'conversation',
        {
          id,
          title: `Thread ${random(9)}`,
          kind: 'group',
          participants: ['scout'],
          leadId: null,
          cardId: null,
          createdBy: 'user',
          createdAt: now,
          updatedAt: now,
          archived: false,
          pinned: false,
          configurations: {},
        } satisfies Conversation,
        'user',
        'Fixture',
      );
      ids.threads.push(id);
    },
    (board) => {
      const id =
        ids.threads.length > 1
          ? ids.threads.splice(1 + random(ids.threads.length - 1), 1)[0]
          : undefined;
      if (id)
        board.record(
          'conversation',
          { ...board.get<Conversation>('conversation', id), deletedAt: now },
          'user',
          'Fixture',
        );
    },
    (board) =>
      board.record(
        'message',
        {
          ...message,
          id: randomUUID(),
          threadId: ids.threads[random(ids.threads.length)]!,
          from: random(2) ? 'scout' : 'user',
          content: `Fictional ${random(99)}`,
        },
        'scout',
        'Fixture',
      ),
    (board) => {
      const id = randomUUID();
      board.record(
        'chat_request',
        {
          id,
          threadId: ids.threads[random(ids.threads.length)]!,
          messageId: randomUUID(),
          content: 'Fictional request',
          attachments: [],
          createdAt: now,
          order: random(100),
          deliveries: [
            { roleId: 'scout', status: random(2) ? 'queued' : 'completed', runId: null, error: '' },
          ],
        } satisfies ChatRequest,
        'user',
        'Fixture',
      );
    },
    (board) =>
      board.record(
        'user_input',
        {
          id: randomUUID(),
          threadId: 'scout',
          sourceThreadId: 'scout',
          roleId: 'scout',
          runId: liveRun.id,
          messageId: randomUUID(),
          cardId: null,
          question: 'Fictional question',
          reason: '',
          continuationNotes: 'Fictional private notes',
          options: [],
          multiSelect: false,
          createdAt: now,
          status: random(2) ? 'pending' : 'answered',
        } satisfies UserInputRequest,
        'scout',
        'Fixture',
      ),
    (board) =>
      board.record(
        'task',
        {
          id: randomUUID(),
          parentRunId: liveRun.id,
          rootRunId: liveRun.id,
          roleId: 'scout',
          cardId: null,
          mode: 'chat',
          trigger: 'message',
          threadId: 'scout',
          content: 'Fictional follow-up',
          status: random(2) ? 'queued' : 'completed',
          runId: null,
          error: '',
          createdAt: now,
        } satisfies AgentTask,
        'scout',
        'Fixture',
      ),
    (board) =>
      board.record(
        'run',
        { ...liveRun, id: randomUUID(), status: random(2) ? 'running' : 'completed' },
        'scout',
        'Fixture',
      ),
    (board) => {
      const id = ids.cards[random(ids.cards.length)];
      if (id)
        board.record(
          'approval',
          {
            id: randomUUID(),
            cardId: id,
            status: random(2) ? 'pending' : 'rejected',
            createdAt: now,
          } as Approval,
          'user',
          'Fixture',
        );
    },
  ];
  // Uncommitted reads inside a transaction always bypass the caches.
  const uncached = <T>(read: () => T) => context.board.db.transaction(read)();
  const compare = (step: string) => {
    const { board } = context;
    for (const defer of [false, true])
      expect(cachedWorkspaceCards(board, defer), `${step} cards`).toEqual(
        workspaceCards(board, defer),
      );
    expect(cachedWorkspaceChatRequests(board, true), step).toEqual(workspaceChatRequests(board));
    expect(cachedWorkspaceUserInputs(board, true), step).toEqual(workspaceUserInputs(board));
    expect(cachedWorkspaceTasks(board, true), step).toEqual(workspaceTasks(board));
    expect(cachedWorkspaceMessages(board), step).toEqual(workspaceMessages(board));
    for (const defer of [false, true])
      expect(workspaceRuns(board, defer), `${step} runs`).toEqual(
        uncached(() => workspaceRuns(board, defer)),
      );
    expect(workspaceApprovals(board), `${step} approvals`).toEqual(
      uncached(() => workspaceApprovals(board)),
    );
  };
  compare('initial');
  let previous = await getDelta();
  let client = previous.json() as Snapshot;
  for (let step = 0; step < 120; step += 1) {
    const edit = edits[random(edits.length)]!;
    const remote = random(4);
    if (remote === 0) {
      const other = new Board(path);
      try {
        edit(other);
      } finally {
        other.close();
      }
    } else if (remote === 1) {
      const other = new Database(path);
      other
        .prepare(
          `UPDATE entities SET json = json_set(json,'$.title',?) WHERE kind IN ('card','conversation')`,
        )
        .run(`Externally renamed ${step}`);
      other.close();
    } else edit(context.board);
    compare(`step ${step}`);
    if (step % 10 === 9) {
      const response = await getDelta(String(previous.headers.etag));
      if (response.statusCode === 200) client = applyWorkspaceDelta(client, response.json());
      expect(client, `delta ${step}`).toStrictEqual((await getDelta()).json());
      previous = response.statusCode === 200 ? response : previous;
    }
  }
});

it('keeps cached sections by reference and copies the other fields', async () => {
  const first = await getDelta();
  const clone = vi.spyOn(globalThis, 'structuredClone');
  context.board.createCard({
    company: 'Fictional',
    title: 'Engineer',
    description: 'Fictional role',
    url: '',
    location: '',
    salary: '',
    tags: [],
  });
  expect((await getDelta(String(first.headers.etag))).statusCode).toBe(200);
  const built = (await snapshot.mock.results.at(-1)!.value) as Snapshot;
  const previous = (await snapshot.mock.results.at(-2)!.value) as Snapshot;
  expect(built.messages).toBe(previous.messages);
  expect(built.cards).not.toBe(previous.cards);
  const copied = new Set(clone.mock.calls.map(([value]) => value));
  // Changed or not, cached sections are immutable and never copied; other inputs always are.
  expect(copied.has(built.queue)).toBe(true);
  for (const key of [
    'cards',
    'messages',
    'notificationMessages',
    'userInputs',
    'chatRequests',
    'tasks',
    'runs',
  ] as const)
    expect(copied.has(built[key]), key).toBe(false);
});

it('advances the transcript revision for a delivery-only change without rebuilding previews', () => {
  const before = cachedWorkspaceMessages(context.board);
  context.board.record(
    'chat_request',
    {
      id: 'delivery-only',
      threadId: 'scout',
      messageId: 'delivery-message',
      content: 'Fictional request',
      attachments: [],
      createdAt: '',
      order: 1,
      deliveries: [{ roleId: 'scout', status: 'running', runId: null, error: '' }],
    } satisfies ChatRequest,
    'user',
    'Fixture',
  );
  const after = cachedWorkspaceMessages(context.board);
  expect(after.messageHistory!.revision).not.toBe(before.messageHistory!.revision);
  expect(after.messages).toBe(before.messages);
  expect(after.messageHistory!.threads).toBe(before.messageHistory!.threads);
});

it('does not label an asynchronous snapshot with a newer state than it contains', async () => {
  const first = await get();
  context.board.record('message', message, 'scout', 'Fictional answer');
  const currentSnapshot = context.snapshot.bind(context);
  snapshot.mockImplementationOnce(async () => {
    const data = await currentSnapshot();
    context.onboarding.save({ version: 1, status: 'completed', step: 1 });
    return data;
  });
  const racing = await get(String(first.headers.etag));
  expect(racing.json().onboarding.status).not.toBe('completed');
  const recovered = await get(String(racing.headers.etag));
  expect(recovered.statusCode).toBe(200);
  expect(recovered.json().onboarding.status).toBe('completed');
});

it('polls and reads historical Markdown names with consecutive dots and long stems', async () => {
  const initial = await get();
  const folder = join(directory, 'profile');
  await writeFile(join(folder, 'ignored.MD'), 'Other extension');
  expect((await get(String(initial.headers.etag))).statusCode).toBe(304);

  const name = `.work..${'a'.repeat(98)}.md`;
  const content = 'Fictional history';
  await writeFile(join(folder, name), content);
  const changed = await get(String(initial.headers.etag));
  expect(changed.statusCode).toBe(200);
  expect(changed.json().profile).toEqual([{ name, content }]);
});

it('never accepts a validator from a previous daemon instance', async () => {
  const initial = await get();
  const restarted = Fastify();
  try {
    registerSnapshot(restarted, { snapshot, snapshotRevision: () => snapshotRevision(context) });
    const result = await restarted.inject({
      method: 'GET',
      url: '/api/snapshot',
      headers: { 'if-none-match': String(initial.headers.etag) },
    });
    expect(result.statusCode).toBe(200);
    expect(result.headers.etag).not.toBe(initial.headers.etag);
  } finally {
    await restarted.close();
  }
});

it('shares only in-flight workspace reads at the same revision', async () => {
  const body = await context.snapshot();
  let release!: (value: Snapshot) => void;
  const waiting = new Promise<Snapshot>((resolve) => {
    release = resolve;
  });
  snapshot.mockReturnValue(waiting);
  const revision = vi.fn(async () => 'unchanged');
  await app.close();
  app = Fastify();
  registerSnapshot(app, { snapshot, snapshotRevision: revision });
  const first = app.inject({ url: '/api/snapshot?view=workspace' });
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
  const second = app.inject({ url: '/api/snapshot?view=workspace' });
  try {
    await vi.waitFor(() => expect(revision).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(snapshot).toHaveBeenCalledOnce();
  } finally {
    release(body);
  }
  const responses = await Promise.all([first, second]);
  expect(responses[0].body).toBe(responses[1].body);
  snapshot.mockResolvedValue(body);
  expect((await app.inject({ url: '/api/snapshot?view=workspace' })).statusCode).toBe(200);
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it('never coalesces different revisions or retains a failed workspace build', async () => {
  const body = await context.snapshot();
  let value = 'first';
  let release!: (value: Snapshot) => void;
  snapshot.mockImplementationOnce(
    () =>
      new Promise<Snapshot>((resolve) => {
        release = resolve;
      }),
  );
  snapshot.mockResolvedValue(body);
  await app.close();
  app = Fastify();
  registerSnapshot(app, { snapshot, snapshotRevision: async () => value });
  const first = app.inject({ url: '/api/snapshot?view=workspace' });
  await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
  value = 'second';
  let second;
  try {
    second = await app.inject({ url: '/api/snapshot?view=workspace' });
  } finally {
    release(body);
  }
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect((await first).headers.etag).not.toBe(second.headers.etag);
  snapshot.mockRejectedValueOnce(new Error('Fictional read failure'));
  expect((await app.inject({ url: '/api/snapshot?view=workspace' })).statusCode).toBe(500);
  expect((await app.inject({ url: '/api/snapshot?view=workspace' })).statusCode).toBe(200);
  expect(snapshot).toHaveBeenCalledTimes(4);
});

it.each([0, 60000])(
  'detects equal-size writes with identical metadata then caches stable notes with %i ms of clock skew',
  async (skew) => {
    const path = join(directory, 'profile', 'fictional.md');
    await writeFile(path, 'first');
    const same = await stat(path);
    const now = Math.max(same.ctimeMs, same.mtimeMs) - skew;
    const revision = () => noteRevisions(context, [path]);
    const original = await revision()(path, same, now);
    await writeFile(path, 'other');
    const changed = await revision()(path, same, now);
    expect(changed).not.toEqual(original);
    expect(await revision()(path, same, now + 1500)).toEqual(changed);
    // A steady-state revision with unchanged metadata does not reopen the file.
    await unlink(path);
    expect(await revision()(path, same, now + 2000)).toEqual(changed);
  },
);
