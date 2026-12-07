import {
  cardInput,
  currentEventVersion,
  type Card,
  type Role,
  type Run,
  type Skill,
} from '@pitchcrew/core';
import { afterEach, expect, it } from 'vitest';
import {
  Board,
  BoardStorageError,
  blobRefSql,
  decodeStoredEvent,
  isBlobRef,
  jobSourceRevision,
  resolveStoredValue,
  runSkills,
} from '../src/index.ts';
import { formAssessment } from './fixtures/form.ts';
import { packet } from './fixtures/packet.ts';

const boards: Board[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
});
const open = () => {
  const board = new Board(':memory:');
  boards.push(board);
  return board;
};
const skills = [
  { id: 'skill-1', name: 'Fictional skill', content: 'Prefer short sentences.' },
] as unknown as Skill[];
const role = { id: 'writer', name: 'Writer', model: 'fixture-model', reasoning: 'high' } as Role;
const run = (patch: Partial<Run> = {}): Run => ({
  id: 'run-1',
  cardId: null,
  roleId: 'writer',
  runtime: 'demo',
  status: 'completed',
  message: '',
  startedAt: '',
  finishedAt: null,
  configuration: { role, revision: 'r1', skills, skillsRevision: 's1' },
  ...patch,
});
const storedRow = (board: Board) =>
  board.db.prepare('SELECT id, json FROM events ORDER BY id DESC LIMIT 1').get() as {
    id: number;
    json: string;
  };
const stored = (board: Board) => JSON.parse(storedRow(board).json);
const blobCount = (board: Board) =>
  (board.db.prepare('SELECT count(*) AS count FROM blobs').get() as { count: number }).count;

it('stores each run and card sub-document once and decodes it back byte for byte', () => {
  const board = open();
  const original = run();
  const event = board.record('run', original, 'writer', 'Started');
  expect(event.version).toBe(currentEventVersion);
  expect(event.data).toBe(original);
  const data = stored(board).data;
  expect(isBlobRef(data.configuration.role)).toBe(true);
  expect(isBlobRef(data.configuration.skills)).toBe(true);
  expect(data.configuration.revision).toBe('r1');
  const decoded = decodeStoredEvent(board, storedRow(board));
  expect(JSON.stringify(decoded)).toBe(JSON.stringify(event));

  const card = board.createCard(cardInput.parse({ company: 'Blob Fixture', title: 'Engineer' }));
  const updated = board.updateCard(
    card.id,
    { packet, formAssessments: [formAssessment(card.id)] },
    'writer',
    'Drafted',
  );
  const cardData = stored(board).data;
  expect(isBlobRef(cardData.packet)).toBe(true);
  expect(isBlobRef(cardData.formAssessments)).toBe(true);
  expect(decodeStoredEvent(board, storedRow(board)).data).toEqual(updated);
  // Card projections stay inline, so approvals and readers keep hashing the packet itself.
  expect(board.get<Card>('card', card.id)).toEqual(updated);
});

it.each([
  ['null', null],
  ['empty', []],
])('keeps %s and absent sub-documents inline', (_label, value) => {
  const board = open();
  board.record(
    'run',
    run({ configuration: { role, revision: 'r', skills: value as never, skillsRevision: 's' } }),
    'writer',
    'Started',
  );
  expect(stored(board).data.configuration.skills).toEqual(value);
  board.record('run', run({ id: 'run-2', configuration: undefined }), 'writer', 'Started');
  expect(stored(board).data).not.toHaveProperty('configuration');
  const card = board.createCard(cardInput.parse({ company: 'Inline Fixture', title: 'Engineer' }));
  expect(stored(board).data.packet).toBeNull();
  expect(stored(board).data).not.toHaveProperty('formAssessments');
  board.updateCard(card.id, { formAssessments: [] }, 'writer', 'Cleared');
  expect(stored(board).data.formAssessments).toEqual([]);
  expect(blobCount(board)).toBe(1);
});

it('shares one blob between identical sub-documents', () => {
  const board = open();
  board.record('run', run(), 'writer', 'Started');
  const first = stored(board).data.configuration;
  board.record('run', run({ id: 'run-2' }), 'writer', 'Started');
  expect(stored(board).data.configuration).toEqual(first);
  expect(blobCount(board)).toBe(2);
});

it('keeps an existing marker, refuses an unknown one and never mutates the caller', () => {
  const board = open();
  const original = run({ status: 'running' });
  const copy = structuredClone(original);
  board.record('run', original, 'writer', 'Started');
  expect(original).toEqual(copy);
  // A board-read run holds its skills as a marker; writing it again keeps the same marker.
  const read = board.get<Run>('run', 'run-1');
  expect(isBlobRef(read.configuration?.skills)).toBe(true);
  expect(isBlobRef(read.configuration?.role)).toBe(false);
  board.record('run', { ...read, status: 'failed' }, 'system', 'Recovered');
  expect(stored(board).data.configuration.skills).toEqual(read.configuration?.skills);
  expect(runSkills(board, board.get<Run>('run', 'run-1'))).toEqual(skills);
  expect(board.history('run-1')[0].data).toMatchObject({ status: 'failed' });
  expect((board.history('run-1')[0].data as Run).configuration?.skills).toEqual(skills);

  const before = blobCount(board);
  const unknown = {
    ...read,
    id: 'run-3',
    configuration: { ...read.configuration!, skills: { blob: 'f'.repeat(64) } },
  };
  expect(() => board.record('run', unknown, 'system', 'Broken')).toThrow(BoardStorageError);
  expect(blobCount(board)).toBe(before);
});

it('resolves markers passed back in at every path; only the event and run skills keep them', () => {
  const board = open();
  const card = board.createCard(cardInput.parse({ company: 'Marker Fixture', title: 'Engineer' }));
  const assessments = [formAssessment(card.id)];
  board.updateCard(card.id, { packet, formAssessments: assessments }, 'writer', 'Drafted');
  const markers = stored(board).data as Card;
  const again = board.record(
    'card',
    { ...board.get<Card>('card', card.id), ...markers },
    'writer',
    'Recorded again',
  );
  expect(again.data).toMatchObject({ packet, formAssessments: assessments });
  expect(board.get<Card>('card', card.id)).toMatchObject({ packet, formAssessments: assessments });
  expect(stored(board).data).toMatchObject({
    packet: markers.packet,
    formAssessments: markers.formAssessments,
  });

  board.record('run', run({ status: 'running' }), 'writer', 'Started');
  const configuration = stored(board).data.configuration as Run['configuration'];
  expect(isBlobRef(configuration?.role)).toBe(true);
  const recovered = board.record(
    'run',
    run({ status: 'failed', configuration }),
    'system',
    'Recovered',
  );
  expect((recovered.data as Run).configuration).toMatchObject({ role, skills });
  const projected = board.get<Run>('run', 'run-1');
  expect(projected.configuration?.role).toEqual(role);
  expect(projected.configuration?.skills).toEqual(configuration?.skills);
  expect(stored(board).data.configuration).toEqual(configuration);
});

it('matches isBlobRef in SQL for every shape', () => {
  const board = open();
  const hex = 'a'.repeat(64);
  for (const value of [
    { blob: hex },
    { blob: hex, model: 'extra' },
    { blob: 'A'.repeat(64) },
    { blob: hex.slice(1) },
    { blob: 7 },
    { other: hex },
    [hex],
    hex,
    null,
  ])
    expect(
      board.db
        .prepare(`SELECT ${blobRefSql('@doc', '$.value')} AS ref`)
        .pluck()
        .get({ doc: JSON.stringify({ value }) }),
    ).toBe(isBlobRef(value) ? 1 : 0);
});

it('returns full data from events and history and resolves single values', () => {
  const board = open();
  board.record('run', run(), 'writer', 'Started');
  expect(board.events()[0].data).toEqual(run());
  expect(board.history('run-1')[0].data).toEqual(run());
  const marker = board.db
    .prepare("SELECT json_extract(json,'$.data.configuration.skills') AS skills FROM events")
    .get() as { skills: string };
  expect(resolveStoredValue(board, marker.skills, 'fixture')).toEqual(skills);
  expect(resolveStoredValue(board, '[]', 'fixture')).toEqual([]);
});

it('names the event and path when stored data is missing', () => {
  const board = open();
  const missing = { blob: 'e'.repeat(64) };
  const event = {
    id: 0,
    version: 45,
    kind: 'card',
    entityId: 'card-x',
    data: { id: 'card-x', packet: missing },
    actor: 'writer',
    message: 'Fixture',
    createdAt: '',
  };
  const id = Number(
    board.db.prepare('INSERT INTO events(json) VALUES (?)').run(JSON.stringify(event))
      .lastInsertRowid,
  );
  expect(() => board.events()).toThrow(`event ${id} at data.packet`);
  expect(() => resolveStoredValue(board, JSON.stringify(missing), 'the queued packet')).toThrow(
    BoardStorageError,
  );
  expect(() =>
    runSkills(
      board,
      run({ configuration: { role, revision: 'r', skills: missing, skillsRevision: 's' } }),
    ),
  ).toThrow('run run-1 at configuration.skills');
});

it('stamps the current source revision on every saved card, replacing a stale one', () => {
  const board = open();
  const card = board.createCard(
    cardInput.parse({ company: 'Revision Fixture', title: 'Engineer' }),
  );
  expect(card.sourceRevision).toBe(jobSourceRevision(card));
  const stale = { ...card, description: 'Edited posting', sourceRevision: 'stale' };
  const saved = board.record('card', stale, 'user', 'Edited').data as Card;
  expect(stale.sourceRevision).toBe('stale');
  expect(saved.sourceRevision).toBe(jobSourceRevision(stale));
  expect(board.get<Card>('card', card.id).sourceRevision).toBe(saved.sourceRevision);
  // A packet save or a move leaves the posting, and so the revision, unchanged.
  expect(board.updateCard(card.id, { packet }, 'writer', 'Drafted').sourceRevision).toBe(
    saved.sourceRevision,
  );
  expect(board.move(card.id, 'shortlisted', 'user').sourceRevision).toBe(saved.sourceRevision);
});

it('replays a blob-format board to the same projections, skills markers included', () => {
  const board = open();
  board.record('run', run(), 'writer', 'Started');
  const card = board.createCard(cardInput.parse({ company: 'Replay Fixture', title: 'Engineer' }));
  board.updateCard(card.id, { packet }, 'writer', 'Drafted');
  const entities = board.db.prepare('SELECT rowid,* FROM entities ORDER BY rowid').all();
  board.rebuild();
  expect(board.db.prepare('SELECT rowid,* FROM entities ORDER BY rowid').all()).toEqual(entities);
});
