import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardInput, currentEventVersion, type Card, type Role, type Run } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { Board, BoardFormatError, BoardRecoveryError, BoardStorageError } from '../src/index.ts';
import { writeInlineBoard } from './fixtures/inline-board.ts';
import { packet } from './fixtures/packet.ts';

const directories: string[] = [];
const boards: Board[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const file = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-board-format-'));
  directories.push(directory);
  return join(directory, 'pitchcrew.db');
};
const open = (filename: string) => {
  const board = new Board(filename);
  boards.push(board);
  return board;
};
const raw = (filename: string, sql: string) => {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
};
const stamp = (filename: string) => raw(filename, 'PRAGMA user_version')[0];
const run = (skills: Run['configuration'] extends infer C ? C : never): Run => ({
  id: 'run-1',
  cardId: null,
  roleId: 'writer',
  runtime: 'demo',
  status: 'completed',
  message: '',
  startedAt: '',
  finishedAt: null,
  configuration: skills,
});
const configuration = {
  role: { id: 'writer', name: 'Writer', model: 'fixture-model' } as Role,
  revision: 'r1',
  skills: [{ id: 'skill-1', name: 'Fictional skill', content: 'Use short sentences.' }],
  skillsRevision: 's1',
} as unknown as NonNullable<Run['configuration']>;

it('creates a fresh board in the blob format, with its stamp and schema in one step', () => {
  const filename = file();
  const board = open(filename);
  expect(board.format).toBe(1);
  expect(stamp(filename)).toEqual({ user_version: currentEventVersion });
  const names = raw(filename, "SELECT name FROM sqlite_master WHERE type IN ('table','index')");
  expect(names).toContainEqual({ name: 'blobs' });
  expect(names).toContainEqual({ name: 'events_entity_history' });
  expect(names).not.toContainEqual({ name: 'events_entity_id' });
});

it.each([0, 44])(
  'keeps a stamp-%i board with tables inline: v44 events, no markers, stamp 44',
  (initial) => {
    const filename = file();
    writeInlineBoard(filename, initial);
    let board = open(filename);
    expect(board.format).toBe(0);
    expect(stamp(filename)).toEqual({ user_version: 44 });
    const card = board.createCard(
      cardInput.parse({ company: 'Inline Fixture', title: 'Engineer' }),
    );
    // A spread of a card read from a blob-format board carries a revision this format never updates.
    board.record(
      'card',
      { ...board.get<Card>('card', card.id), packet, sourceRevision: 'f'.repeat(64) },
      'writer',
      'Drafted',
    );
    board.record('run', run(configuration), 'writer', 'Started');
    expect(board.get<Card>('card', card.id)).not.toHaveProperty('sourceRevision');
    expect(raw(filename, "SELECT json FROM events WHERE json LIKE '%sourceRevision%'")).toEqual([]);
    expect(board.get<Run>('run', 'run-1').configuration?.skills).toEqual(configuration.skills);
    board.close();
    // Reopened twice after a skipped migration: still 44, so a build before blobs opens it.
    board = open(filename);
    board.close();
    board = open(filename);
    expect(board.format).toBe(0);
    expect(stamp(filename)).toEqual({ user_version: 44 });
    expect(raw(filename, 'SELECT count(*) AS count FROM blobs')).toEqual([{ count: 0 }]);
    expect(
      raw(filename, "SELECT DISTINCT json_extract(json,'$.version') AS version FROM events"),
    ).toEqual([{ version: 44 }]);
    expect(raw(filename, 'SELECT json FROM events WHERE json LIKE \'%"blob"%\'')).toEqual([]);
    expect(
      raw(filename, "SELECT name FROM sqlite_master WHERE name='events_entity_history'"),
    ).toEqual([]);
  },
);

it('refuses to write a stored-data marker to an inline board', () => {
  const filename = file();
  writeInlineBoard(filename);
  const board = open(filename);
  const marker = { blob: 'a'.repeat(64) };
  expect(() =>
    board.record('run', run({ ...configuration, skills: marker }), 'writer', 'Started'),
  ).toThrow(BoardStorageError);
  expect(raw(filename, 'SELECT count(*) AS count FROM events')).toEqual([{ count: 0 }]);
});

it.each([
  ['with tables', true],
  ['without tables', false],
])('refuses a newer board %s and leaves its bytes unchanged', (_label, tables) => {
  const filename = file();
  const db = new Database(filename);
  if (tables) db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, json TEXT)');
  db.pragma(`user_version = ${currentEventVersion + 1}`);
  db.close();
  const before = readFileSync(filename);
  expect(() => new Board(filename)).toThrow(BoardFormatError);
  expect(readFileSync(filename).equals(before)).toBe(true);
});

it('refuses a stamped board that lacks its required tables', () => {
  const filename = file();
  const db = new Database(filename);
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, json TEXT)');
  db.pragma('user_version = 45');
  db.close();
  expect(() => new Board(filename)).toThrow(BoardRecoveryError);
});

it('treats a zero-byte file as a fresh board', () => {
  const filename = file();
  writeFileSync(filename, '');
  expect(open(filename).format).toBe(1);
});
