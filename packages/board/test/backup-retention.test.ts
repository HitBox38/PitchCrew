import Database from 'better-sqlite3';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  vi.restoreAllMocks();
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
  expect(await retainMigrationBackup(directory, board, adoptedAt + 13 * day)).toBe('kept');
  expect(existsSync(backup)).toBe(true);
  expect(await retainMigrationBackup(directory, board, adoptedAt + 15 * day)).toBe('deleted');
  expect(existsSync(backup)).toBe(false);
  expect(readMigrationRecord(board.db)?.backupDeletedAt).toEqual(expect.any(String));
  expect(await retainMigrationBackup(directory, board, adoptedAt + 16 * day)).toBe('none');
});

it('keeps a backup that is not the migrated source, logging why', async () => {
  const { directory, board, backup, adoptedAt } = await migrated();
  writeFileSync(backup, 'a different file');
  const lines: string[] = [];
  expect(
    await retainMigrationBackup(directory, board, adoptedAt + 15 * day, (line) => lines.push(line)),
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
  board.db.prepare('UPDATE board_migration SET json = ? WHERE id = 1').run(
    JSON.stringify({
      ...record,
      source: { ...record.source, bytes: stats.size, mtimeMs: stats.mtimeMs },
    }),
  );
  expect(await retainMigrationBackup(directory, board, adoptedAt + 15 * day)).toBe('kept');
  expect(existsSync(backup)).toBe(true);
});

it('keeps a backup beside an inline board or a board with no migration record', async () => {
  const inline = folder();
  writeInlineBoard(inline.board);
  writeFileSync(inline.backup, 'backup');
  expect(
    await retainMigrationBackup(inline.directory, open(inline.board), Date.now() + 30 * day),
  ).toBe('kept');
  const fresh = folder();
  writeFileSync(fresh.backup, 'backup');
  expect(
    await retainMigrationBackup(fresh.directory, open(fresh.board), Date.now() + 30 * day),
  ).toBe('kept');
  expect(existsSync(inline.backup) && existsSync(fresh.backup)).toBe(true);
});

describe('the primary is checked before the backup goes', () => {
  const kept = async (
    board: Parameters<typeof retainMigrationBackup>[1],
    directory: string,
    adoptedAt: number,
  ) => {
    const lines: string[] = [];
    const result = await retainMigrationBackup(directory, board, adoptedAt + 15 * day, (line) =>
      lines.push(line),
    );
    expect(lines).toHaveLength(1);
    return { result, line: lines[0] };
  };

  it('keeps the backup when a migrated event refers to stored data the primary lost', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    board.db.exec('DROP TRIGGER blobs_no_delete');
    board.db.exec(
      "DELETE FROM blobs WHERE digest = (SELECT json_extract(json,'$.data.packet.blob') FROM events WHERE json_extract(json,'$.data.packet.blob') IS NOT NULL LIMIT 1)",
    );
    expect(await kept(board, directory, adoptedAt)).toMatchObject({
      result: 'kept',
      line: expect.stringContaining('stored data for event'),
    });
    expect(existsSync(backup)).toBe(true);
    expect(readMigrationRecord(board.db)?.backupDeletedAt).toBeNull();
  });

  it('keeps the backup when the primary fails its integrity check', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    const pragma = board.db.pragma.bind(board.db);
    vi.spyOn(board.db, 'pragma').mockImplementation((source, options) =>
      source === 'quick_check' ? 'row 1 missing from index' : pragma(source, options),
    );
    expect(await kept(board, directory, adoptedAt)).toMatchObject({
      result: 'kept',
      line: expect.stringContaining('integrity check'),
    });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when the open board is not the file at the board path', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    const other = { db: board.db, format: board.format, opened: { dev: 0n, ino: 1n } };
    expect(await kept(other, directory, adoptedAt)).toMatchObject({ result: 'kept' });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when a migrated event is missing from an otherwise valid primary', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    board.db.exec('DROP TRIGGER events_no_delete');
    board.db.exec('DELETE FROM events WHERE id = (SELECT min(id) FROM events)');
    expect(board.db.pragma('quick_check', { simple: true })).toBe('ok');
    expect(await kept(board, directory, adoptedAt)).toMatchObject({
      result: 'kept',
      line: expect.stringContaining('missing after the migration'),
    });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when stored data no longer matches its digest', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    board.db.exec('DROP TRIGGER blobs_no_update');
    board.db.exec(
      `UPDATE blobs SET json = substr(json, 1, length(json) - 1) WHERE rowid = (SELECT min(rowid) FROM blobs)`,
    );
    expect(await kept(board, directory, adoptedAt)).toMatchObject({ result: 'kept' });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when the adoption time does not parse', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    const record = readMigrationRecord(board.db)!;
    board.db
      .prepare('UPDATE board_migration SET json = ? WHERE id = 1')
      .run(JSON.stringify({ ...record, adoptedAt: 'not a date' }));
    expect(await kept(board, directory, adoptedAt)).toMatchObject({
      result: 'kept',
      line: expect.stringContaining('adoption time'),
    });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when its path names another file after a batch yields', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    // Same bytes and times, another file: only its identity tells them apart.
    const copy = `${backup}.copy`;
    copyFileSync(backup, copy);
    const { atime, mtime } = statSync(backup);
    utimesSync(copy, atime, mtime);
    const lines: string[] = [];
    const retained = retainMigrationBackup(directory, board, adoptedAt + 15 * day, (line) =>
      lines.push(line),
    );
    let settled = false;
    void retained.finally(() => (settled = true));
    // One try per yield until the check ends; Windows refuses while the check has the backup open.
    let swapped = false;
    while (!swapped && !settled) {
      await new Promise((resolve) => setImmediate(resolve));
      try {
        renameSync(copy, backup);
        swapped = true;
      } catch (error) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''))
          throw error;
      }
    }
    expect(swapped).toBe(true);
    expect(await retained).toBe('kept');
    expect(lines).toEqual([expect.stringContaining('a file changed while it was being checked')]);
    expect(existsSync(backup)).toBe(true);
  });

  it('pages past the largest safe integer without repeating or skipping an event', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    const { count } = board.db.prepare('SELECT count(*) AS count FROM events').get() as {
      count: number;
    };
    expect(count).toBeLessThan(1999);
    // The first 2,000-event page ends at 2^53 + 3, which a double rounds up to 2^53 + 4.
    board.db
      .exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${1999 - count})
      INSERT INTO events(id, json) SELECT 9007199254740995 - i, '{"kind":"fixture"}' FROM n`);
    board.db.prepare('INSERT INTO events(id, json) VALUES (9007199254740996, ?)').run(
      JSON.stringify({
        kind: 'run',
        data: { configuration: { role: { blob: 'd'.repeat(64) } } },
      }),
    );
    expect(await kept(board, directory, adoptedAt)).toMatchObject({
      result: 'kept',
      line: expect.stringContaining('event 9007199254740996'),
    });
    expect(existsSync(backup)).toBe(true);
  });

  it('keeps the backup when the record was never verified', async () => {
    const { directory, board, backup, adoptedAt } = await migrated();
    const record = readMigrationRecord(board.db)!;
    board.db
      .prepare('UPDATE board_migration SET json = ? WHERE id = 1')
      .run(JSON.stringify({ ...record, verifiedAt: null }));
    expect(await kept(board, directory, adoptedAt)).toMatchObject({ result: 'kept' });
    expect(existsSync(backup)).toBe(true);
  });
});

it('never deletes a backup moved aside, and a fresh install has none', async () => {
  const paths = folder();
  writeLegacyBoard(paths.board);
  writeFileSync(paths.backup, 'older backup');
  await prepareBoard(paths.directory, { build: () => 'build-a' });
  const board = open(paths.board);
  const adoptedAt = Date.parse(readMigrationRecord(board.db)!.adoptedAt!);
  expect(await retainMigrationBackup(paths.directory, board, adoptedAt + 15 * day)).toBe('deleted');
  expect(
    readdirSync(paths.directory).filter((name) => name.startsWith('pitchcrew.pre-migration.')),
  ).toHaveLength(1);
  const fresh = folder();
  expect(await retainMigrationBackup(fresh.directory, open(fresh.board))).toBe('none');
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
