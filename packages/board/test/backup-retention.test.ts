import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  acknowledgeStorageNotice,
  Board,
  prepareBoard,
  readMigrationRecord,
  retainMigrationBackup,
  storageNotice,
} from '../src/index.ts';
import { writeInlineBoard } from './fixtures/inline-board.ts';
import { writeLegacyBoard } from './fixtures/legacy-board.ts';

const day = 24 * 60 * 60 * 1000;
const directories: string[] = [];
const boards: Board[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const folder = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-retention-'));
  directories.push(directory);
  return {
    directory,
    board: join(directory, 'pitchcrew.db'),
    backup: join(directory, 'pitchcrew.pre-migration.db'),
  };
};
const open = (filename: string) => {
  const board = new Board(filename);
  boards.push(board);
  return board;
};
/** A migrated board, opened once (adopted) at `adoptedAt`. */
const migrated = async () => {
  const paths = folder();
  writeLegacyBoard(paths.board);
  await prepareBoard(paths.directory, { build: () => 'build-a' });
  const board = open(paths.board);
  const adoptedAt = Date.parse(readMigrationRecord(board.db)!.adoptedAt!);
  return { ...paths, board, adoptedAt };
};

it('keeps the backup for 13 days and deletes it after 15, marking the record', async () => {
  const { directory, board, backup, adoptedAt } = await migrated();
  expect(retainMigrationBackup(directory, board, adoptedAt + 13 * day)).toBe('kept');
  expect(existsSync(backup)).toBe(true);
  expect(retainMigrationBackup(directory, board, adoptedAt + 15 * day)).toBe('deleted');
  expect(existsSync(backup)).toBe(false);
  expect(readMigrationRecord(board.db)?.backupDeletedAt).toEqual(expect.any(String));
  expect(retainMigrationBackup(directory, board, adoptedAt + 16 * day)).toBe('none');
});

it('keeps a backup that is not the migrated source, logging why', async () => {
  const { directory, board, backup, adoptedAt } = await migrated();
  writeFileSync(backup, 'a different file');
  const lines: string[] = [];
  expect(
    retainMigrationBackup(directory, board, adoptedAt + 15 * day, (line) => lines.push(line)),
  ).toBe('kept');
  expect(lines).toHaveLength(1);
  expect(existsSync(backup)).toBe(true);
});

it('keeps a backup whose events differ from the record even when size and time match', async () => {
  const { directory, board, backup, adoptedAt } = await migrated();
  const db = new Database(backup, { fileMustExist: true });
  db.exec('DROP TRIGGER events_no_delete');
  db.exec('DELETE FROM events WHERE id = (SELECT max(id) FROM events)');
  db.close();
  const stats = statSync(backup);
  const record = readMigrationRecord(board.db)!;
  board.db
    .prepare('UPDATE board_migration SET json = ? WHERE id = 1')
    .run(
      JSON.stringify({
        ...record,
        source: { ...record.source, bytes: stats.size, mtimeMs: stats.mtimeMs },
      }),
    );
  expect(retainMigrationBackup(directory, board, adoptedAt + 15 * day)).toBe('kept');
  expect(existsSync(backup)).toBe(true);
});

it('keeps a backup beside an inline board or a board with no migration record', () => {
  const inline = folder();
  writeInlineBoard(inline.board);
  writeFileSync(inline.backup, 'backup');
  expect(retainMigrationBackup(inline.directory, open(inline.board), Date.now() + 30 * day)).toBe(
    'kept',
  );
  const fresh = folder();
  writeFileSync(fresh.backup, 'backup');
  expect(retainMigrationBackup(fresh.directory, open(fresh.board), Date.now() + 30 * day)).toBe(
    'kept',
  );
  expect(existsSync(inline.backup) && existsSync(fresh.backup)).toBe(true);
});

it('never deletes a backup moved aside, and a fresh install has none', async () => {
  const paths = folder();
  writeLegacyBoard(paths.board);
  writeFileSync(paths.backup, 'older backup');
  await prepareBoard(paths.directory, { build: () => 'build-a' });
  const board = open(paths.board);
  const adoptedAt = Date.parse(readMigrationRecord(board.db)!.adoptedAt!);
  expect(retainMigrationBackup(paths.directory, board, adoptedAt + 15 * day)).toBe('deleted');
  expect(
    readdirSync(paths.directory).filter((name) => name.startsWith('pitchcrew.pre-migration.')),
  ).toHaveLength(1);
  const fresh = folder();
  expect(retainMigrationBackup(fresh.directory, open(fresh.board))).toBe('none');
});

it('shows the storage notice once, until acknowledged, and drops the path once deleted', async () => {
  const { directory, board, backup, adoptedAt } = await migrated();
  const notice = storageNotice(directory, board.db);
  expect(notice).toMatchObject({
    backupPath: backup,
    keptUntil: new Date(adoptedAt + 14 * day).toISOString(),
  });
  expect(notice!.fromBytes).toBeGreaterThan(0);
  expect(notice!.toBytes).toBeGreaterThan(0);
  expect(acknowledgeStorageNotice(board.db)).toBe(true);
  expect(storageNotice(directory, board.db)).toBeNull();
  expect(acknowledgeStorageNotice(board.db)).toBe(false);
  expect(storageNotice(folder().directory, open(folder().board).db)).toBeNull();
});
