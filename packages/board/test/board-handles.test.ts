import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { Board, prepareBoard } from '../src/index.ts';
import { writeLegacyBoard } from './fixtures/legacy-board.ts';

/** Every connection the board package opens, and an open the test makes fail. */
const handles = vi.hoisted(() => ({
  opened: [] as Database.Database[],
  fails: (_filename: string): boolean => false,
}));
vi.mock('better-sqlite3', async (importOriginal) => {
  const { default: Real } = await importOriginal<{ default: typeof Database }>();
  class Tracked extends Real {
    constructor(filename: string, options?: Database.Options) {
      if (handles.fails(filename))
        throw Object.assign(new Error('Fixture open failure.'), { code: 'SQLITE_CANTOPEN' });
      super(filename, options);
      handles.opened.push(this);
    }
  }
  return { default: Tracked };
});

const directories: string[] = [];
afterEach(() => {
  for (const db of handles.opened.splice(0)) if (db.open) db.close();
  handles.fails = () => false;
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const boardFile = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-handles-'));
  directories.push(directory);
  return { directory, board: join(directory, 'pitchcrew.db') };
};
const stillOpen = () => handles.opened.filter((db) => db.open).length;

it('closes the board when its setup fails after the open', async () => {
  const { board } = boardFile();
  const { default: Real } = await import('better-sqlite3');
  const db = new Real(board);
  // Both tables classify as an inline board, but the kind index has no column to use.
  db.exec(
    'CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT); CREATE TABLE entities (x)',
  );
  db.pragma('user_version = 44');
  db.close();
  handles.opened.length = 0;
  expect(() => new Board(board)).toThrow('no such column');
  expect(handles.opened.length).toBeGreaterThan(0);
  expect(stillOpen()).toBe(0);
});

it('closes the original when the candidate cannot be opened', async () => {
  const { directory, board } = boardFile();
  writeLegacyBoard(board);
  handles.opened.length = 0;
  handles.fails = (filename) => filename.endsWith('pitchcrew.db.migrating');
  expect(await prepareBoard(directory, { build: () => 'build-a' })).toMatchObject({
    kind: 'skipped',
    retry: 'next-launch',
  });
  expect(handles.opened.length).toBeGreaterThan(0);
  expect(stillOpen()).toBe(0);
});
