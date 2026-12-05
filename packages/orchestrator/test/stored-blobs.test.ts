import {
  Board,
  BoardStorageError,
  digestPacket,
  isBlobRef,
  prepareBoard,
  runSkills,
} from '@pitchcrew/board';
import {
  cardInput,
  type AgentTask,
  type Card,
  type ChatRequest,
  type Role,
  type Run,
  type Skill,
} from '@pitchcrew/core';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeInlineBoard } from '../../board/test/fixtures/inline-board.ts';
import { writeLegacyBoard } from '../../board/test/fixtures/legacy-board.ts';
import Database from 'better-sqlite3';
import { packet } from '../../board/test/fixtures/packet.ts';
import { finishChatActivity, recordChatActivity } from '../src/crew/chat-activity.ts';
import { readCardHistory } from '../src/crew/gateway/card-history.ts';
import { crewToolDetail } from '../src/crew/gateway/tool-details.ts';
import { readPipeline } from '../src/crew/pipeline/query.ts';
import { newerPacketSaved } from '../src/crew/queue/packet-version.ts';
import type { CrewContext } from '../src/crew/types.ts';
import { workspaceEvents } from '../src/crew/workspace-projection.ts';
import { createDaemon } from '../src/server.ts';
import { isolateRuntimes, reservePort, restoreRuntimes } from './helpers/daemon.ts';

const boards: Board[] = [];
const directories: string[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
/** A blob-format board in memory, or an inline board from before blobs. */
const open = (format: 0 | 1 = 1) => {
  let filename = ':memory:';
  if (!format) {
    const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-stored-blobs-'));
    directories.push(directory);
    filename = join(directory, 'pitchcrew.db');
    writeInlineBoard(filename);
  }
  const board = new Board(filename);
  boards.push(board);
  expect(board.format).toBe(format);
  return board;
};
const skills = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Fictional method', content: 'Be brief.' },
] as unknown as Skill[];
const role = (patch: Partial<Role> = {}) =>
  ({ id: 'writer', name: 'Writer', model: 'role-model', reasoning: 'high', ...patch }) as Role;
const run = (patch: Partial<Run> = {}): Run => ({
  id: 'run-1',
  cardId: null,
  roleId: 'writer',
  runtime: 'demo',
  status: 'running',
  message: 'Fixture',
  startedAt: '',
  finishedAt: null,
  configuration: { role: role(), revision: 'r1', skills, skillsRevision: 's1' },
  ...patch,
});

describe('raw readers of stored sub-documents', () => {
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const sources = (directory: string): string[] =>
    readdirSync(directory).flatMap((name) => {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  const production = readdirSync(root)
    .map((name) => join(root, name, 'src'))
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isDirectory())
    .flatMap(sources)
    .map((path) => ({
      path: relative(root, path).replaceAll('\\', '/'),
      text: readFileSync(path, 'utf8'),
    }));

  it('decode events only inside the board', () => {
    expect(production.length).toBeGreaterThan(100);
    const outside = production.filter(
      ({ path, text }) =>
        !path.startsWith('board/') && !path.startsWith('core/') && /\bdecodeEvent\b/.test(text),
    );
    expect(outside.map(({ path }) => path)).toEqual([]);
  });

  it('read encoded paths in SQL only where markers are handled', () => {
    const allowed = [
      'board/src/board/blobs.ts',
      'orchestrator/src/crew/workspace-projection.ts',
      'orchestrator/src/crew/queue/packet-version.ts',
    ];
    const encoded =
      /\$\.data\.configuration\.|\$\.data\.packet|\$\.data\.formAssessments|\$\.configuration\.skills/;
    expect(
      production
        .filter(({ path, text }) => !allowed.includes(path) && encoded.test(text))
        .map(({ path }) => path),
    ).toEqual([]);
  });
});

it('summarizes pipeline events with the real packet digest and returns run skills', () => {
  const board = open();
  const card = board.createCard(
    cardInput.parse({ company: 'Pipeline Fixture', title: 'Engineer' }),
  );
  board.updateCard(card.id, { packet }, 'writer', 'Drafted');
  board.record('run', run({ status: 'completed' }), 'writer', 'Finished');
  const events = readPipeline(board, { section: 'events' }).items as {
    kind: string;
    packetDigest?: string | null;
  }[];
  expect(events.find((event) => event.kind === 'card' && event.packetDigest)?.packetDigest).toBe(
    digestPacket(card.id, packet),
  );
  expect(isBlobRef(board.get<Run>('run', 'run-1').configuration?.skills)).toBe(true);
  const detail = readPipeline(board, { section: 'run_configuration', entityId: 'run-1' }) as {
    configuration: { skills: Skill[] };
  };
  expect(detail.configuration.skills).toEqual(skills);
});

it('names the skill a board-read run reads', () => {
  const board = open();
  board.record('run', run(), 'writer', 'Started');
  const read = board.get<Run>('run', 'run-1');
  expect(isBlobRef(read.configuration?.skills)).toBe(true);
  expect(
    crewToolDetail(
      { board } as unknown as CrewContext,
      { runId: read.id, roleId: 'writer', cardId: null },
      read,
      'read_skill',
      { input: { skillId: skills[0]!.id } },
    ),
  ).toBe('Fictional method');
});

it('keeps launch skills when saved turn activity re-records a board-read run', () => {
  const board = open();
  const context = {
    board,
    runActivities: new Map(),
    controllers: new Map(),
    closing: false,
    publishChat: vi.fn(),
  } as unknown as CrewContext;
  board.record('run', run({ threadId: 'writer' }), 'writer', 'Started');
  recordChatActivity(context, 'run-1', {
    id: 'step',
    kind: 'tool',
    status: 'running',
    label: 'Read',
  });
  finishChatActivity(context, 'run-1');
  const saved = board.get<Run>('run', 'run-1');
  expect(saved.activity?.[0]).toMatchObject({ status: 'interrupted' });
  expect(runSkills(board, saved)).toEqual(skills);
  expect((board.history('run-1')[0].data as Run).configuration?.skills).toEqual(skills);
});

describe.each([
  ['blob', 1],
  ['inline', 0],
] as const)('recent workspace events on the %s format', (_label, format) => {
  it.each([
    ['the role', role(), 'role-model', 'high'],
    [
      'the run when the role leaves it empty',
      role({ model: '', reasoning: undefined }),
      'run-model',
      'low',
    ],
  ])('take the model and reasoning from %s', (_case, savedRole, model, reasoning) => {
    const board = open(format);
    board.record(
      'run',
      run({
        model: 'run-model',
        reasoning: 'low',
        configuration: { role: savedRole, revision: 'r', skills, skillsRevision: 's' },
      }),
      'writer',
      'Started',
    );
    for (const deferred of [false, true])
      expect(workspaceEvents(board, deferred)[0]?.data).toMatchObject({ model, reasoning });
  });

  it('drop whole assessments and the brief only when deferred, and blank packet bodies', () => {
    const board = open(format);
    const card = board.createCard(
      cardInput.parse({ company: 'Events Fixture', title: 'Engineer' }),
    );
    const assessment = { id: 'assessment', cardId: card.id, fields: [] } as never;
    board.updateCard(card.id, { packet, formAssessments: [assessment] }, 'writer', 'Drafted');
    const [full] = workspaceEvents(board, false);
    expect(full?.data).toMatchObject({ packet, formAssessments: [assessment], description: '' });
    const deferred = workspaceEvents(board, true)[0]!;
    expect(deferred.data).not.toHaveProperty('formAssessments');
    expect(deferred.data).not.toHaveProperty('applicationContext');
    expect((deferred.data as Card).packet).toEqual({
      ...packet,
      coverLetter: '',
      formAnswers: '',
      note: '',
      claims: [],
    });
  });
});

it('reports a missing stored role only for an exact marker on a run', () => {
  const board = open();
  const insert = (kind: string, id: string, data: object) =>
    board.db.prepare('INSERT INTO events(json) VALUES (?)').run(
      JSON.stringify({
        id: 0,
        version: 45,
        kind,
        entityId: id,
        data: { id, ...data },
        actor: 'writer',
        message: 'Fixture',
        createdAt: '',
      }),
    );
  const unknown = 'd'.repeat(64);
  // An inline role with extra metadata that happens to hold a text `blob`, and another kind.
  insert('run', 'run-inline', {
    ...run({ id: 'run-inline', model: 'run-model' }),
    configuration: { role: { ...role({ model: 'inline-model' }), blob: unknown } },
  });
  insert('task', 'task-x', { status: 'queued', configuration: { role: { blob: unknown } } });
  for (const deferred of [false, true])
    expect(
      workspaceEvents(board, deferred).find((event) => event.entityId === 'run-inline')?.data,
    ).toMatchObject({ model: 'inline-model' });
  insert('run', 'run-x', {
    ...run({ id: 'run-x', model: 'run-model' }),
    configuration: { role: { blob: unknown } },
  });
  expect(() => workspaceEvents(board, true)).toThrow(BoardStorageError);
  expect(() => workspaceEvents(board, false)).toThrow('data.configuration.role');
});

describe.each([
  ['inline', 0],
  ['newly encoded', 1],
] as const)('the queued-packet check on an %s baseline', (_label, format) => {
  const fixture = (kind: 'task' | 'chat_request') => {
    const board = open(format);
    const context = { board } as unknown as CrewContext;
    const queue = (id: string) =>
      kind === 'task'
        ? board.record('task', { id, status: 'queued' } as AgentTask, 'writer', 'Queued')
        : board.record('chat_request', { id, threadId: 'writer' } as ChatRequest, 'user', 'Sent');
    // Work recorded before the job existed has no baseline to compare.
    queue('before-the-job');
    const card = board.createCard(cardInput.parse({ company: 'Queue Fixture', title: 'Engineer' }));
    const check = (id: string) =>
      newerPacketSaved(context, board.get<Card>('card', card.id), kind, id);
    return { board, card, queue, check };
  };

  it.each(['task', 'chat_request'] as const)(
    'compares the %s with the packet it was queued against',
    (kind) => {
      const { board, card, queue, check } = fixture(kind);
      board.updateCard(card.id, { packet }, 'writer', 'Drafted');
      queue('unchanged');
      // Same-card events that keep the packet do not count as newer.
      board.move(card.id, 'shortlisted', 'user');
      expect(check('unchanged')).toBe(false);
      expect(check('before-the-job')).toBe(false);
      board.updateCard(card.id, { packet: { ...packet, note: 'Rewritten' } }, 'writer', 'Rewrote');
      expect(check('unchanged')).toBe(true);
      expect(check('before-the-job')).toBe(false);
    },
  );

  it.each(['task', 'chat_request'] as const)(
    'treats a %s queued before any packet as superseded',
    (kind) => {
      const { board, card, queue, check } = fixture(kind);
      board.move(card.id, 'shortlisted', 'user');
      queue('no-packet-yet');
      board.updateCard(card.id, { packet }, 'writer', 'Drafted');
      expect(check('no-packet-yet')).toBe(true);
    },
  );
});

it.each(['task', 'chat_request'] as const)(
  'compares a %s queued on an inline board with its packet after the board migrates',
  async (kind) => {
    const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-stored-blobs-'));
    directories.push(directory);
    const filename = join(directory, 'pitchcrew.db');
    writeInlineBoard(filename);
    let board = new Board(filename);
    const queue = (id: string) =>
      kind === 'task'
        ? board.record('task', { id, status: 'queued' } as AgentTask, 'writer', 'Queued')
        : board.record('chat_request', { id, threadId: 'writer' } as ChatRequest, 'user', 'Sent');
    queue('before-the-job');
    const card = board.createCard(cardInput.parse({ company: 'Queue Fixture', title: 'Engineer' }));
    const empty = board.createCard(
      cardInput.parse({ company: 'Empty Fixture', title: 'Engineer' }),
    );
    board.updateCard(card.id, { packet }, 'writer', 'Drafted');
    queue('unchanged');
    board.move(card.id, 'shortlisted', 'user');
    board.move(empty.id, 'shortlisted', 'user');
    queue('no-packet-yet');
    board.close();
    expect(await prepareBoard(directory, { build: () => 'fixture-build' })).toMatchObject({
      kind: 'migrated',
    });
    board = new Board(filename);
    boards.push(board);
    expect(board.format).toBe(1);
    const context = { board } as unknown as CrewContext;
    const check = (id: string, cardId = card.id) =>
      newerPacketSaved(context, board.get<Card>('card', cardId), kind, id);
    expect(check('unchanged')).toBe(false);
    expect(check('before-the-job')).toBe(false);
    board.updateCard(empty.id, { packet }, 'writer', 'Drafted');
    expect(check('no-packet-yet', empty.id)).toBe(true);
    board.updateCard(card.id, { packet: { ...packet, note: 'Rewritten' } }, 'writer', 'Rewrote');
    expect(check('unchanged')).toBe(true);
  },
);

it('raises a missing queued packet as a storage fault, never as a newer packet', () => {
  const board = open();
  const context = { board } as unknown as CrewContext;
  const card = board.createCard(cardInput.parse({ company: 'Missing Fixture', title: 'Engineer' }));
  board.db.prepare('INSERT INTO events(json) VALUES (?)').run(
    JSON.stringify({
      id: 0,
      version: 45,
      kind: 'card',
      entityId: card.id,
      data: { ...card, packet: { blob: 'c'.repeat(64) } },
      actor: 'writer',
      message: 'Fixture',
      createdAt: '',
    }),
  );
  board.record('task', { id: 'queued', status: 'queued' } as AgentTask, 'writer', 'Queued');
  const current = board.updateCard(card.id, { packet }, 'writer', 'Drafted');
  expect(() => newerPacketSaved(context, current, 'task', 'queued')).toThrow(BoardStorageError);
});

it('reads a skipped inline board whose legacy values are shaped like stored data', async () => {
  isolateRuntimes();
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-stored-blobs-'));
  directories.push(directory);
  const filename = join(directory, 'pitchcrew.db');
  writeLegacyBoard(filename);
  const marker = JSON.stringify({ blob: 'e'.repeat(64) });
  const db = new Database(filename);
  // The latest card and run again, with a marker-shaped packet and role and no stored data.
  const copies = [
    ['card', '$.data.packet'],
    ['run', '$.data.configuration.role'],
  ].map(([kind, path]) => {
    const copy = db
      .prepare(
        `INSERT INTO events(json) SELECT json_set(json, @path, json(@marker)) FROM events
         WHERE id = (SELECT max(id) FROM events WHERE json_extract(json,'$.kind') = @kind
           AND json_type(json, @path) = 'object') RETURNING id, json_extract(json,'$.entityId') AS entityId`,
      )
      .get({ kind, path, marker }) as { id: number; entityId: string };
    expect(copy).toBeDefined();
    return copy;
  });
  db.close();
  const reservation = await reservePort();
  reservation.release();
  const daemon = await createDaemon({
    directory,
    port: reservation.port,
    seedSkills: false,
    ui: false,
  });
  try {
    const { board } = daemon.service;
    expect(board.format).toBe(0);
    await daemon.service.snapshot();
    for (const deferred of [false, true]) expect(workspaceEvents(board, deferred)).not.toEqual([]);
    const [card, run] = copies.map(
      ({ id, entityId }) => board.history(entityId).find((event) => event.id === id)?.data,
    );
    expect(card).toMatchObject({ packet: JSON.parse(marker) });
    expect(run).toMatchObject({ configuration: { role: JSON.parse(marker) } });
  } finally {
    await daemon.close();
    restoreRuntimes();
  }
});

it('keeps launch skills when startup recovery re-records an interrupted run', async () => {
  isolateRuntimes();
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-stored-blobs-'));
  directories.push(directory);
  const start = async () => {
    const reservation = await reservePort();
    reservation.release();
    return createDaemon({ directory, port: reservation.port, seedSkills: false, ui: false });
  };
  try {
    let daemon = await start();
    daemon.service.board.record('run', run({ threadId: 'writer' }), 'writer', 'Started');
    await daemon.close();
    daemon = await start();
    try {
      const recovered = daemon.service.board.get<Run>('run', 'run-1');
      expect(recovered.status).toBe('failed');
      expect(isBlobRef(recovered.configuration?.skills)).toBe(true);
      expect(runSkills(daemon.service.board, recovered)).toEqual(skills);
    } finally {
      await daemon.close();
    }
  } finally {
    restoreRuntimes();
  }
});

it.each([
  ['blob', 1, 'events_entity_history'],
  ['inline', 0, 'events_entity_id'],
] as const)(
  'seeks the per-entity event index for queued packets and job history on the %s format',
  (_label, format, index) => {
    const board = open(format);
    const card = board.createCard(cardInput.parse({ company: 'Plan Fixture', title: 'Engineer' }));
    board.updateCard(card.id, { packet }, 'writer', 'Drafted');
    board.record('task', { id: 'queued', status: 'queued' } as AgentTask, 'writer', 'Queued');
    const prepare = vi.spyOn(board.db, 'prepare');
    newerPacketSaved(
      { board } as unknown as CrewContext,
      board.get<Card>('card', card.id),
      'task',
      'queued',
    );
    readCardHistory(board, card.id, {});
    readCardHistory(board, card.id, { eventId: board.history(card.id)[0]!.id });
    const queries = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes('FROM events'));
    prepare.mockRestore();
    expect(queries.length).toBeGreaterThanOrEqual(2);
    for (const sql of queries.filter((sql) => !sql.includes('WHERE id = ?'))) {
      const parameters = sql.includes('min(id)')
        ? [card.id, 'queued', 'task']
        : [card.id, 1e15, 10];
      const plan = (
        board.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters) as { detail: string }[]
      )
        .map(({ detail }) => detail)
        .join(' | ');
      expect(plan, sql).toContain(`INDEX ${index}`);
      expect(plan, sql).not.toContain('SCAN events');
    }
  },
);
