import { currentEventVersion, decodeEvent } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  statfsSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import {
  assertInline,
  blobRefSql,
  decodeStoredEvent,
  encodeBlobs,
  eventBlobPaths,
  projectedData,
  resolveBlobs,
} from './blobs.ts';
import type { BlobCache } from './blobs.ts';
import { createBoardContext } from './context.ts';
import { BoardRecoveryError, BoardStorageError, classifyBoard } from './format.ts';
import {
  backupFile,
  backupRetentionMs,
  boardFile,
  candidateFile,
  migrationTable,
  readMigrationRecord,
  updateMigrationRecord,
  type MigrationRecord,
} from './migration-record.ts';
import { boardIndexes, boardTables, boardTriggers } from './schema.ts';

/** Named boundaries a test can interrupt; every copy, index, trigger and check batch has one. */
export type MigrationStep =
  | 'checkpoint'
  | 'journal'
  | 'link'
  | 'prefetch'
  | 'events'
  | 'entities'
  | 'tables'
  | 'sequence'
  | 'record'
  | 'index'
  | 'trigger'
  | 'verify'
  | 'seal'
  | 'stamp'
  | 'sealed';

export interface PrepareBoardOptions {
  /** The build a deterministic failure is recorded against; read only when a board migrates. */
  build: () => string | Promise<string>;
  /** Migration progress from 0 to 1 with a short detail. */
  report?: (detail: string, progress: number) => void;
  log?: (line: string) => void;
  /** A stop arrived: the migration stops at its next batch and removes what it made. */
  cancelled?: () => boolean;
  /** Test-only: runs at each boundary and may throw or wait. */
  step?: (name: MigrationStep) => void | Promise<void>;
  /** Test-only file system faults. */
  files?: Partial<Files>;
}

interface Files {
  link: (existing: string, path: string) => void;
  rename: (from: string, to: string) => void;
  unlink: (path: string) => void;
  freeBytes: (directory: string) => number;
  syncDirectory: (directory: string) => void;
}

/** `fresh` only when no board, candidate or backup exists: the crew's first open creates it. */
export type PreparedBoard =
  | { kind: 'fresh' | 'current' }
  | { kind: 'migrated'; fromBytes: number; toBytes: number; backupPath: string }
  | { kind: 'skipped'; reason: string; retry: 'next-launch' | 'after-update' };

export const migrationFailureFile = 'migration-failure.json';
export const migrationAttemptFile = 'migration-attempt.json';

const batchRows = 250;
const batchMs = 50;
const prefetchChunk = 8 * 1024 * 1024;
const coreTables = new Set(['events', 'entities', 'blobs']);
/** Event kinds whose data can hold a stored-data reference. */
const referenceKinds = new Set<string | null>(['run', 'card']);

/** A skipped migration. Deterministic ones wait for another build; transient ones retry next launch. */
class Skip extends Error {
  constructor(
    readonly reason: string,
    readonly deterministic: boolean,
    readonly eventId?: number,
  ) {
    super(reason);
  }
}

/** I/O, space, lock and cancellation faults may pass; everything else would repeat on this build. */
const transient = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    typeof code === 'string' &&
    (/^SQLITE_(BUSY|LOCKED|FULL|IOERR|CANTOPEN|NOMEM|READONLY)/.test(code) ||
      /^E[A-Z]+$/.test(code))
  );
};

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const sidecars = (path: string) =>
  ['-wal', '-shm', '-journal'].map((suffix) => path + suffix).filter((file) => existsSync(file));
/** Same `dev` and non-zero `ino`: a hard link to the same file. */
const sameFile = (left: string, right: string) => {
  try {
    const a = statSync(left, { bigint: true });
    const b = statSync(right, { bigint: true });
    return a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
};
const readJson = <T>(path: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
};
const writeAtomic = (
  path: string,
  value: unknown,
  rename: (from: string, to: string) => void = renameSync,
) => {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value));
  try {
    rename(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
};
const removeIfPresent = (path: string, unlink: (path: string) => void = unlinkSync) => {
  if (existsSync(path)) unlink(path);
};
const fsyncPath = (path: string, flags: string) => {
  const descriptor = openSync(path, flags);
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
};
/** Windows refuses a directory fsync; NTFS orders its metadata log instead. */
const syncDirectory = (directory: string) => {
  if (process.platform !== 'win32') fsyncPath(directory, 'r');
};
const freeBytes = (directory: string) => {
  try {
    const stats = statfsSync(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};
const fileBytes = (path: string) => (existsSync(path) ? statSync(path).size : 0);
/** Whether the path still holds an inline board the crew can open; only then may cleanup remove the candidate and backup. */
const holdsInlineBoard = (path: string) => {
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      const board = classifyBoard(db, path);
      if (board.kind !== 'board' || board.format !== 0) return false;
      // The core reads, and the projection write `record` prepares, must work on its schema.
      db.prepare('SELECT id, json FROM events ORDER BY id DESC LIMIT 1').get();
      db.prepare('SELECT json FROM entities WHERE kind = ? AND id = ? ORDER BY rowid').get('', '');
      db.prepare(
        'INSERT INTO entities(kind,id,json) VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET json=excluded.json',
      );
      return true;
    } finally {
      db.close();
    }
  } catch (error) {
    // A lock says nothing about the board: keep every file and let the next start decide.
    if (/^SQLITE_(BUSY|LOCKED)/.test(String((error as { code?: unknown } | null)?.code)))
      throw new Error(
        'Another process held the board while Pitchcrew checked it after a failed storage update. Nothing was changed; start Pitchcrew again.',
        { cause: error },
      );
    return false;
  }
};
/** A free `pitchcrew.pre-migration.<UTC stamp>[-n].db`: a rename must never replace a backup. */
const asidePath = (directory: string, now = new Date()) => {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  for (let n = 0; ; n++) {
    const path = join(directory, `pitchcrew.pre-migration.${stamp}${n ? `-${n}` : ''}.db`);
    if (!existsSync(path)) return path;
  }
};

interface Schema {
  tables: string[];
  indexes: string[];
  triggers: string[];
  unknown?: string;
}

/** Ordinary rowid tables, their indexes and triggers; anything else stops the migration. */
const inspectSchema = (db: Database.Database): Schema => {
  const schema: Schema = { tables: [], indexes: [], triggers: [] };
  const objects = db
    .prepare('SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master ORDER BY rowid')
    .all() as { type: string; name: string; tableName: string; sql: string | null }[];
  for (const { type, name, tableName, sql } of objects) {
    if (type === 'table') {
      if (coreTables.has(name) || name === 'sqlite_sequence') continue;
      // shortcut: WITHOUT ROWID and virtual tables stop the migration; no board has one yet.
      if (
        name.startsWith('sqlite_') ||
        name === 'board_migration' ||
        !sql ||
        /^\s*CREATE\s+VIRTUAL/i.test(sql) ||
        /\)\s*WITHOUT\s+ROWID\s*$/i.test(sql)
      )
        return { ...schema, unknown: `table ${name}` };
      schema.tables.push(name);
    } else if (type === 'index') {
      if (sql && !coreTables.has(tableName)) schema.indexes.push(sql);
    } else if (type === 'trigger') {
      if (sql && !coreTables.has(tableName)) schema.triggers.push(sql);
    } else return { ...schema, unknown: `${type} ${name}` };
  }
  return schema;
};

interface Identity {
  bytes: number;
  mtimeMs: number;
}

/**
 * Leaves `pitchcrew.db` as an existing board this build opens, or absent on a fresh install (the
 * crew's first open creates it), migrating an inline board to the blob format once. The original
 * is always at the board path or the backup link: the backup is linked before the candidate is
 * built, and the only change to the board path is one replacing rename of a verified, sealed
 * candidate. Runs under the board lease. Throws `BoardRecoveryError` when the files are in a
 * state it must not guess about, and `BoardFormatError` for a newer board.
 */
export const prepareBoard = async (
  directory: string,
  options: PrepareBoardOptions,
): Promise<PreparedBoard> => {
  const files: Files = {
    link: linkSync,
    rename: renameSync,
    unlink: unlinkSync,
    freeBytes,
    syncDirectory,
    ...options.files,
  };
  const log = options.log ?? (() => {});
  const board = join(directory, boardFile);
  const candidate = join(directory, candidateFile);
  const backup = join(directory, backupFile);
  const attemptPath = join(directory, migrationAttemptFile);
  const failurePath = join(directory, migrationFailureFile);
  const leftovers = [candidate, backup].filter((path) => existsSync(path));
  // After the switch the rename must reach the disk before anything writes to the new board.
  const syncSwitched = () => {
    try {
      files.syncDirectory(directory);
    } catch {
      throw new BoardRecoveryError(
        'The board was switched to the new storage format, but the data folder could not be synced, so Pitchcrew does not open it yet. Restart Pitchcrew to retry; the original is kept as the backup.',
        [board, backup].filter((path) => existsSync(path)),
      );
    }
  };
  if (!existsSync(board)) {
    if (leftovers.length)
      throw new BoardRecoveryError(
        'The board file is missing but migration files remain, so Pitchcrew does not create a new board. Restore the backup to pitchcrew.db, or remove these files to start fresh.',
        [board, ...leftovers],
      );
    // The crew's first open creates it, after onboarding has seen a new install.
    return { kind: 'fresh' };
  }

  // Step 0: classify under the lease, writing nothing. A hot journal is recovered by this open.
  const db = new Database(board, { fileMustExist: true });
  let identity: Identity;
  let schema: Schema;
  let build: string;
  let unfinished: number;
  const recordFailure = (failure: Skip) => {
    try {
      writeAtomic(
        failurePath,
        {
          build,
          failedAt: new Date().toISOString(),
          reason: failure.reason,
          ...(failure.eventId !== undefined && { eventId: failure.eventId }),
        },
        files.rename,
      );
      return true;
    } catch {
      log(`Could not record the migration failure in ${failurePath}.`);
      return false;
    }
  };
  const skip = (reason: string, deterministic: boolean): PreparedBoard => {
    if (deterministic) recordFailure(new Skip(reason, true));
    return { kind: 'skipped', reason, retry: deterministic ? 'after-update' : 'next-launch' };
  };
  try {
    const kind = classifyBoard(db, board);
    if (kind.kind === 'empty') {
      if (leftovers.length)
        throw new BoardRecoveryError(
          'The board file is empty but migration files remain, so Pitchcrew leaves it unchanged. Restore the backup to pitchcrew.db, or remove these files to start fresh.',
          [board, ...leftovers],
        );
      db.close();
      createBoardContext(board).close();
      return { kind: 'current' };
    }
    if (kind.format === 1) {
      if (readMigrationRecord(db)?.adoptedAt === null) syncSwitched();
      if (existsSync(candidate)) log(`Ignored a leftover ${candidate} beside the migrated board.`);
      removeIfPresent(attemptPath);
      return { kind: 'current' };
    }
    // The candidate is derived from the board or the backup; a backup that is the board's own
    // link is an earlier attempt's.
    try {
      for (const path of [candidate, `${candidate}-journal`]) removeIfPresent(path, files.unlink);
      if (sameFile(backup, board)) files.unlink(backup);
    } catch {
      return {
        kind: 'skipped',
        reason: 'a leftover migration file could not be removed',
        retry: 'next-launch',
      };
    }

    // Step 1: decide.
    build = await options.build();
    const failure = readJson<{ build?: string; reason?: string }>(failurePath);
    if (failure?.build === build)
      return {
        kind: 'skipped',
        reason: failure.reason ?? 'it failed before',
        retry: 'after-update',
      };
    const attempt = readJson<{ build?: string; unfinished?: number }>(attemptPath);
    unfinished = attempt?.build === build ? (attempt.unfinished ?? 0) : 0;
    if (unfinished >= 2) {
      // The failure lands before the attempt record goes, so an interruption keeps one of them.
      const reason = 'it stopped twice without finishing';
      if (recordFailure(new Skip(reason, true))) removeIfPresent(attemptPath);
      return { kind: 'skipped', reason, retry: 'after-update' };
    }
    if (files.freeBytes(directory) < fileBytes(board) + fileBytes(`${board}-wal`))
      return skip('there is not enough free disk space', false);
    schema = inspectSchema(db);
    if (schema.unknown) return skip(`the board holds an unsupported ${schema.unknown}`, true);

    // Step 2: fold the WAL into the file and leave it with no sidecars.
    options.report?.('Preparing', 0);
    try {
      await options.step?.('checkpoint');
      const [checkpoint] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
      if (checkpoint?.busy) return skip('another process was using the board', false);
      if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
        return skip('the board could not leave WAL mode', false);
      await options.step?.('journal');
    } catch (error) {
      if (!transient(error)) throw error;
      return skip(error instanceof Error ? error.message : String(error), false);
    }
  } finally {
    if (db.open) db.close();
  }
  if (sidecars(board).length) return skip('the board still had journal files', false);
  const stats = statSync(board);
  identity = { bytes: stats.size, mtimeMs: stats.mtimeMs };

  let result: PreparedBoard;
  try {
    // A hard stop leaves this behind; two of them in a row stop retrying on this build.
    writeAtomic(attemptPath, { build, unfinished: unfinished + 1 }, files.rename);
    result = await migrate({
      directory,
      board,
      candidate,
      backup,
      build,
      identity,
      schema,
      files,
      options,
    });
  } catch (error) {
    const failure =
      error instanceof Skip
        ? error
        : new Skip(error instanceof Error ? error.message : String(error), !transient(error));
    // A handled failure is not a crash: only a killed attempt counts toward the stop limit.
    try {
      removeIfPresent(attemptPath);
    } catch {
      log(`Could not remove ${attemptPath}.`);
    }
    // The board went missing, empty or unusable: the candidate and backup may be the only copies.
    if (!holdsInlineBoard(board))
      throw new BoardRecoveryError(
        'The board file went missing or became unusable during the storage update, so Pitchcrew keeps the migration files and does not open or create a board. Restore the backup to pitchcrew.db.',
        [board, ...[candidate, backup].filter((path) => existsSync(path))],
      );
    // Before the swap a stop or failure removes what this attempt made; the board is untouched.
    try {
      for (const path of [candidate, `${candidate}-journal`]) removeIfPresent(path, files.unlink);
      if (sameFile(backup, board)) files.unlink(backup);
    } catch {
      log(`Could not remove ${candidate} or ${backup}; the next start removes them.`);
    }
    if (failure.deterministic) recordFailure(failure);
    return {
      kind: 'skipped',
      reason: failure.reason,
      retry: failure.deterministic ? 'after-update' : 'next-launch',
    };
  }
  // The board path now holds the migration: nothing below may report a skip or remove the backup.
  syncSwitched();
  try {
    removeIfPresent(attemptPath);
    removeIfPresent(failurePath);
  } catch {
    log(`Could not remove ${attemptPath} or ${failurePath}.`);
  }
  return result;
};

interface Migration {
  directory: string;
  board: string;
  candidate: string;
  backup: string;
  build: string;
  identity: Identity;
  schema: Schema;
  files: Files;
  options: PrepareBoardOptions;
}

/** Steps 3–9. Throws to skip; returns only after the candidate replaced the board. */
const migrate = async (migration: Migration): Promise<PreparedBoard> => {
  const { board, candidate, backup, files, options } = migration;
  const pause = async (detail: string, progress: number, step: MigrationStep, collect = true) => {
    options.report?.(detail, Math.min(1, Math.max(0, progress)));
    if (collect) (globalThis as { Bun?: { gc(force: boolean): void } }).Bun?.gc(true);
    await nextTurn();
    if (options.cancelled?.()) throw new Skip('Pitchcrew is stopping', false);
    await options.step?.(step);
  };

  // Step 3: never replace an older backup; link the original so it is never absent.
  if (existsSync(backup)) {
    if (sameFile(backup, board)) files.unlink(backup);
    else
      try {
        files.rename(backup, asidePath(migration.directory));
      } catch {
        throw new Skip('an older backup could not be moved aside', false);
      }
  }
  try {
    files.link(board, backup);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EXDEV')
      throw new Skip('this disk does not support the backup link', true);
    throw new Skip('the backup link could not be created', false);
  }
  await pause('Reading', 0.01, 'link', false);

  // Step 4: warm the cache with sequential reads.
  const handle = await open(board, 'r');
  try {
    const buffer = Buffer.allocUnsafe(prefetchChunk);
    for (let position = 0; position < migration.identity.bytes;) {
      const { bytesRead } = await handle.read(buffer, 0, prefetchChunk, position);
      if (!bytesRead) break;
      position += bytesRead;
      const read = position / migration.identity.bytes;
      await pause('Reading', 0.01 + 0.09 * read, 'prefetch', false);
    }
  } finally {
    await handle.close();
  }

  const toBytes = await buildCandidate(migration, pause);

  // Step 9: before every attempt the board must still be the migrated file, linked to the
  // backup, with no journal; a holder may have written before it let go.
  options.report?.('Switching', 0.99);
  const deadline = performance.now() + 5000;
  for (;;) {
    if (options.cancelled?.()) throw new Skip('Pitchcrew is stopping', false);
    const now = statSync(board);
    if (
      !sameFile(board, backup) ||
      now.size !== migration.identity.bytes ||
      now.mtimeMs !== migration.identity.mtimeMs ||
      sidecars(board).length
    )
      throw new Skip('the board changed while it was being migrated', false);
    try {
      files.rename(candidate, board);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== 'EBUSY' && code !== 'EPERM') || performance.now() >= deadline)
        throw new Skip('the board file was in use', false);
      await delay(100);
    }
  }
  return { kind: 'migrated', fromBytes: migration.identity.bytes, toBytes, backupPath: backup };
};

type Pause = (detail: string, progress: number, step: MigrationStep) => Promise<void>;
type Key = number | bigint;

/** Keyset pages by `key` ascending; the first page has no lower bound, so no rowid is skipped. */
const pages = (
  db: Database.Database,
  select: string,
  key: string,
  configure = (statement: Database.Statement) => statement,
) => {
  const first = configure(db.prepare(`${select} ORDER BY ${key} LIMIT ${batchRows}`));
  const next = configure(
    db.prepare(`${select} WHERE ${key} > ? ORDER BY ${key} LIMIT ${batchRows}`),
  );
  return (after: Key | undefined) => (after === undefined ? first.all() : next.all(after));
};

/** Pages in ascending order, each batch ending at 250 rows or about 50 ms. */
const inBatches = async <Row>(
  read: (after: Key | undefined) => Row[],
  key: (row: Row) => Key,
  handle: (row: Row) => void,
  pause: (last: Key) => Promise<void>,
  wrap: (work: () => void) => void = (work) => work(),
) => {
  for (let after: Key | undefined; ;) {
    const rows = read(after);
    if (!rows.length) return;
    const started = performance.now();
    wrap(() => {
      for (const row of rows) {
        handle(row);
        after = key(row);
        if (performance.now() - started >= batchMs) break;
      }
    });
    await pause(after!);
  }
};
const zip = <T>(left: T[], right: T[]) =>
  Array.from(
    { length: Math.max(left.length, right.length) },
    (_, index) => [left[index], right[index]] as const,
  );

// Ids read as bigint: SQLite refuses the smallest rowid back as a double.
type EventRow = { id: bigint; kind: string | null; json: string };
const readEvents = (db: Database.Database) =>
  pages(db, "SELECT id, json_extract(json,'$.kind') AS kind, json FROM events", 'id', (statement) =>
    statement.safeIntegers(true),
  );

/**
 * Step 7's event check, also run by retention: `target` holds every `source` event in lockstep. A
 * run or card event may hold a reference, so it always decodes to the same JSON, row id included;
 * other kinds match byte for byte. Target rows after `through` are newer than the source.
 */
const verifyEvents = (
  source: Database.Database,
  target: Database.Database,
  pause: (last: Key) => Promise<void>,
  through?: bigint,
) => {
  const store = { db: target };
  const sourceEvents = readEvents(source);
  const targetEvents = readEvents(target);
  return inBatches(
    (after) =>
      zip(
        sourceEvents(after) as EventRow[],
        (targetEvents(after) as EventRow[]).filter(
          (row) => through === undefined || row.id <= through,
        ),
      ),
    ([left, right]) => (left ?? right)!.id,
    ([left, right]) => {
      const id = Number((left ?? right)!.id);
      if (!left || !right || left.id !== right.id)
        throw new Skip(`event ${id} is missing after the migration`, true, id);
      if (!referenceKinds.has(left.kind) && !referenceKinds.has(right.kind)) {
        if (left.json !== right.json) throw new Skip(`event ${id} did not verify`, true, id);
        return;
      }
      const cache: BlobCache = new Map();
      if (
        JSON.stringify(decodeStoredEvent(store, { id, json: right.json }, cache)) !==
        JSON.stringify({ ...decodeEvent(left.json), id })
      )
        throw new Skip(`event ${id} did not verify`, true, id);
    },
    pause,
  );
};

/** Steps 5–8: build, index, verify and seal the candidate; returns its size. */
const buildCandidate = async (migration: Migration, pause: Pause) => {
  const { board, candidate, schema } = migration;
  if (existsSync(candidate)) throw new Skip('a leftover candidate file is in the way', false);
  const source = new Database(board, { readonly: true, fileMustExist: true });
  let target: Database.Database;
  try {
    target = new Database(candidate);
  } catch (error) {
    source.close();
    throw error;
  }
  try {
    target.pragma('journal_mode = OFF');
    target.pragma('synchronous = OFF');
    target.exec(boardTables);
    target.exec(migrationTable);
    const store = { db: target };
    const inTarget = (work: () => void) => target.transaction(work)();
    const { maxEventId } = source.prepare('SELECT max(id) AS maxEventId FROM events').get() as {
      maxEventId: number | null;
    };
    const { maxRowid } = source.prepare('SELECT max(rowid) AS maxRowid FROM entities').get() as {
      maxRowid: number | null;
    };
    const fraction = (last: Key, max: number | null) => (max ? Number(last) / max : 1);

    // Step 5: events keep their id, version and every byte except encoded sub-documents. An
    // inline board never holds a marker, so a legacy value shaped like one is refused.
    const sourceEvents = readEvents(source);
    const insertEvent = target.prepare('INSERT INTO events(id, json) VALUES (?, ?)');
    let events = 0;
    await inBatches(
      (after) => sourceEvents(after) as EventRow[],
      (row) => row.id,
      (row) => {
        let json = row.json;
        try {
          const event = decodeEvent(row.json);
          assertInline(event.kind, event.data);
          const stored = encodeBlobs(store, event.kind, event.data);
          if (stored !== event.data) json = JSON.stringify({ ...event, data: stored });
        } catch (error) {
          if (transient(error)) throw error;
          if (error instanceof BoardStorageError)
            throw new Skip(
              `event ${row.id} holds a value shaped like stored data`,
              true,
              Number(row.id),
            );
          throw new Skip(`event ${row.id} could not be converted`, true, Number(row.id));
        }
        insertEvent.run(row.id, json);
        events++;
      },
      (last) => pause('Copying events', 0.1 + 0.35 * fraction(last, maxEventId), 'events'),
      inTarget,
    );

    // Entities keep their rowid; run rows hold the skills marker like any format-1 run.
    type EntityRow = { rowid: bigint; kind: string; id: string; json: string };
    const readEntities = (db: Database.Database) =>
      pages(db, 'SELECT rowid, kind, id, json FROM entities', 'rowid', (statement) =>
        statement.safeIntegers(true),
      );
    const sourceEntities = readEntities(source);
    const insertEntity = target.prepare(
      'INSERT INTO entities(rowid, kind, id, json) VALUES (?, ?, ?, ?)',
    );
    let entities = 0;
    await inBatches(
      (after) => sourceEntities(after) as EntityRow[],
      (row) => row.rowid,
      (row) => {
        let json = row.json;
        if (row.kind === 'run') {
          const data = JSON.parse(row.json) as unknown;
          try {
            assertInline('run', data);
          } catch {
            throw new Skip(`the run record ${row.id} holds a value shaped like stored data`, true);
          }
          const projected = projectedData('run', data, encodeBlobs(store, 'run', data));
          if (projected !== data) json = JSON.stringify(projected);
        }
        insertEntity.run(row.rowid, row.kind, row.id, json);
        entities++;
      },
      (last) => pause('Copying records', 0.45 + 0.08 * fraction(last, maxRowid), 'entities'),
      inTarget,
    );

    // Every other ordinary table, by its own DDL and rowid.
    for (const name of schema.tables) {
      const table = quote(name);
      const { sql } = source
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?")
        .get(name) as { sql: string };
      target.exec(sql);
      const columns = (source.pragma(`table_info(${table})`) as { name: string }[]).map((column) =>
        quote(column.name),
      );
      const read = pages(
        source,
        `SELECT rowid, ${columns.join(', ')} FROM ${table}`,
        'rowid',
        (statement) => statement.raw(true).safeIntegers(true),
      );
      const insert = target.prepare(
        `INSERT INTO ${table}(rowid, ${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}, ?)`,
      );
      await inBatches(
        (after) => read(after) as unknown[][],
        (row) => row[0] as bigint,
        (row) => insert.run(...row),
        () => pause('Copying records', 0.53, 'tables'),
        inTarget,
      );
    }

    // Explicit ids added their own sequence rows; the source's are copied exactly.
    inTarget(() => {
      target.exec('DELETE FROM sqlite_sequence');
      const insert = target.prepare('INSERT INTO sqlite_sequence(name, seq) VALUES (?, ?)');
      for (const row of source
        .prepare('SELECT name, seq FROM sqlite_sequence')
        .raw(true)
        .safeIntegers(true)
        .all() as unknown[][])
        insert.run(...row);
    });
    await pause('Copying records', 0.54, 'sequence');
    const record: MigrationRecord = {
      migrationId: randomUUID(),
      fromFormat: 0,
      toFormat: 1,
      build: migration.build,
      source: { ...migration.identity, maxEventId: maxEventId ?? 0, events, entities },
      targetBytes: null,
      verifiedAt: null,
      adoptedAt: null,
      noticeShownAt: null,
      backupDeletedAt: null,
    };
    target
      .prepare('INSERT INTO board_migration(id, json) VALUES (1, ?)')
      .run(JSON.stringify(record));
    await pause('Copying records', 0.55, 'record');

    // Step 6: indexes, then triggers, one statement per turn.
    const indexes = [...boardIndexes(1), ...schema.indexes];
    for (const [index, statement] of indexes.entries()) {
      target.exec(statement);
      await pause('Building indexes', 0.55 + 0.1 * ((index + 1) / indexes.length), 'index');
    }
    for (const statement of [...boardTriggers, ...schema.triggers]) {
      target.exec(statement);
      await pause('Building indexes', 0.65, 'trigger');
    }

    // Step 7: verify in lockstep.
    await verifyEvents(source, target, (last) =>
      pause('Checking', 0.65 + 0.25 * fraction(last, maxEventId), 'verify'),
    );
    const targetEntities = readEntities(target);
    await inBatches(
      (after) => zip(sourceEntities(after) as EntityRow[], targetEntities(after) as EntityRow[]),
      ([left, right]) => (left ?? right)!.rowid,
      ([left, right]) => {
        if (
          !left ||
          !right ||
          left.rowid !== right.rowid ||
          left.kind !== right.kind ||
          left.id !== right.id
        )
          throw new Skip('a record is missing after the migration', true);
        // A run record holds the skills marker, so it is always resolved and compared.
        if (
          left.kind === 'run'
            ? JSON.stringify(
                resolveBlobs(store, 'run', JSON.parse(right.json), `run ${right.id}`),
              ) !== JSON.stringify(JSON.parse(left.json))
            : left.json !== right.json
        )
          throw new Skip(`the ${left.kind} record did not verify`, true);
      },
      (last) => pause('Checking', 0.9 + 0.04 * fraction(last, maxRowid), 'verify'),
    );
    // Every table by count, independent of the paging above; other tables and the sequence also
    // by set difference. The source attaches the candidate.
    source.prepare('ATTACH ? AS migrated').run(candidate);
    try {
      for (const name of ['events', 'entities']) {
        const count = (database: string) =>
          (
            source.prepare(`SELECT count(*) AS count FROM ${database}.${name}`).get() as {
              count: number;
            }
          ).count;
        if (count('main') !== count('migrated'))
          throw new Skip(`table ${name} did not verify`, true);
      }
      for (const name of [...schema.tables, 'sqlite_sequence']) {
        const table = quote(name);
        const columns = name === 'sqlite_sequence' ? 'name, seq' : 'rowid, *';
        const count = (database: string) =>
          (
            source.prepare(`SELECT count(*) AS count FROM ${database}.${table}`).get() as {
              count: number;
            }
          ).count;
        const differs = (from: string, to: string) =>
          source
            .prepare(
              `SELECT 1 FROM (SELECT ${columns} FROM ${from}.${table} EXCEPT SELECT ${columns} FROM ${to}.${table}) LIMIT 1`,
            )
            .get();
        if (
          count('main') !== count('migrated') ||
          differs('main', 'migrated') ||
          differs('migrated', 'main')
        )
          throw new Skip(`table ${name} did not verify`, true);
        await pause('Checking', 0.95, 'verify');
      }
    } finally {
      source.exec('DETACH migrated');
    }
    // Nothing reads the original again; its handle must not hold the board during the switch.
    source.close();
    if (target.pragma('quick_check', { simple: true }) !== 'ok')
      throw new Skip('the migrated board failed its integrity check', true);
    const { pageCount, pageSize } = {
      pageCount: target.pragma('page_count', { simple: true }) as number,
      pageSize: target.pragma('page_size', { simple: true }) as number,
    };
    const toBytes = pageCount * pageSize;
    updateMigrationRecord(target, { verifiedAt: new Date().toISOString(), targetBytes: toBytes });

    // Step 8: seal, then sync the file (and on POSIX its directory).
    target.pragma('journal_mode = DELETE');
    target.pragma('synchronous = FULL');
    await pause('Finishing', 0.97, 'seal');
    target.pragma(`user_version = ${currentEventVersion}`);
    target.close();
    await pause('Finishing', 0.98, 'stamp');
    fsyncPath(candidate, 'r+');
    migration.files.syncDirectory(migration.directory);
    await pause('Finishing', 0.98, 'sealed');
    return toBytes;
  } finally {
    if (source.open) source.close();
    if (target.open) target.close();
  }
};

export type RetentionResult = 'deleted' | 'kept' | 'none';

const scanRows = 2000;
const firstEvents = `SELECT id, json FROM events ORDER BY id LIMIT ${scanRows}`;
const nextEvents = `SELECT id, json FROM events WHERE id > ? ORDER BY id LIMIT ${scanRows}`;
/** The first event in a page whose marker has no stored data, and the page's last id. */
const missingReference = (page: string) => `WITH page AS (${page})
  SELECT (SELECT max(id) FROM page) AS last, (SELECT ref.id FROM (${eventBlobPaths
    .map(
      ({ kind, path }) =>
        `SELECT p.id, json_extract(p.json,'${path}.blob') AS digest FROM page p
          WHERE json_extract(p.json,'$.kind') = '${kind}' AND ${blobRefSql('p.json', path)}`,
    )
    .join(' UNION ALL ')}) ref LEFT JOIN blobs ON blobs.digest = ref.digest
    WHERE blobs.digest IS NULL LIMIT 1) AS missing`;
/** Device and inode, with size and modification time when `content` counts too. */
const fileIdentity = (path: string, content = false) => {
  try {
    const { dev, ino, size, mtimeNs } = statSync(path, { bigint: true });
    return [dev, ino, ...(content ? [size, mtimeNs] : [])].join(':');
  } catch {
    return undefined;
  }
};

/**
 * Deletes the pre-migration backup only when the open board is the verified, adopted migration
 * that made it, adopted at least 14 days ago, and the file is still that migration's source: same
 * size and modification time, and the same last event id and event count. The primary must still
 * be the open file and pass `quick_check`; its migrated events must match the backup's as step 7
 * checks them, every stored value must hash to its digest, and every event's marker must have its
 * stored data. The checks run in batches that yield, so both files are checked again just before
 * the unlink. Anything else keeps the file and logs why once. Files moved aside by a later attempt
 * are never deleted.
 */
export const retainMigrationBackup = async (
  directory: string,
  board: { db: Database.Database; format: number; opened?: { dev: bigint; ino: bigint } },
  now = Date.now(),
  log: (line: string) => void = () => {},
): Promise<RetentionResult> => {
  const backup = join(directory, backupFile);
  const primaryPath = join(directory, boardFile);
  if (!existsSync(backup)) return 'none';
  const keep = (reason: string): RetentionResult => {
    log(`Kept the pre-migration board at ${backup}: ${reason}.`);
    return 'kept';
  };
  if (board.format !== 1) return keep('the open board is not migrated');
  const record = readMigrationRecord(board.db);
  if (!record?.adoptedAt || !record.verifiedAt)
    return keep('the open board has no verified and adopted migration record');
  if (record.backupDeletedAt) return keep('the record says it was already deleted');
  const adoptedAt = Date.parse(record.adoptedAt);
  if (!Number.isFinite(adoptedAt)) return keep('the migration record has no valid adoption time');
  if (now - adoptedAt < backupRetentionMs) return 'kept';
  const primary = fileIdentity(primaryPath);
  const original = fileIdentity(backup, true);
  if (!board.opened || primary !== `${board.opened.dev}:${board.opened.ino}`)
    return keep('the open board is no longer the file at pitchcrew.db');
  const stats = statSync(backup);
  if (stats.size !== record.source.bytes || stats.mtimeMs !== record.source.mtimeMs)
    return keep('it is not the file this board was migrated from');
  const pause = async () => {
    await nextTurn();
    if (!board.db.open) throw new Error('the board closed before its check finished');
  };
  try {
    const source = new Database(backup, { readonly: true, fileMustExist: true });
    try {
      const events = source
        .prepare('SELECT max(id) AS maxEventId, count(*) AS events FROM events')
        .safeIntegers(true)
        .get() as { maxEventId: bigint | null; events: bigint };
      if (
        Number(events.maxEventId ?? 0) !== record.source.maxEventId ||
        Number(events.events) !== record.source.events
      )
        return keep('its events differ from the migration record');
      if (board.db.pragma('quick_check', { simple: true }) !== 'ok')
        return keep('the board failed its integrity check');
      // The migrated prefix is immutable, so a live board is checked like the candidate was.
      const through = events.maxEventId ?? 0n;
      await verifyEvents(source, board.db, pause, through);
      const { count } = board.db
        .prepare('SELECT count(*) AS count FROM events WHERE id <= ?')
        .safeIntegers(true)
        .get(through) as { count: bigint };
      if (count !== events.events) return keep('its migrated events differ from the backup');
    } finally {
      source.close();
    }
    const blobs = pages(board.db, 'SELECT rowid, digest, json FROM blobs', 'rowid', (statement) =>
      statement.safeIntegers(true),
    );
    await inBatches(
      (after) => blobs(after) as { rowid: bigint; digest: string; json: string }[],
      (row) => row.rowid,
      (row) => {
        JSON.parse(row.json);
        if (createHash('sha256').update(row.json).digest('hex') !== row.digest)
          throw new Error(`the stored data for ${row.digest} does not match its digest`);
      },
      pause,
    );
    const first = board.db.prepare(missingReference(firstEvents)).safeIntegers(true);
    const next = board.db.prepare(missingReference(nextEvents)).safeIntegers(true);
    for (let after: bigint | undefined; ;) {
      const page = (after === undefined ? first.get() : next.get(after)) as {
        last: bigint | null;
        missing: bigint | null;
      };
      if (page.missing !== null)
        return keep(`the board is missing stored data for event ${page.missing}`);
      if (page.last === null) break;
      after = page.last;
      await pause();
    }
  } catch (error) {
    return keep(error instanceof Error ? error.message : String(error));
  }
  if (fileIdentity(primaryPath) !== primary || fileIdentity(backup, true) !== original)
    return keep('a file changed while it was being checked');
  // Unlink first: an interruption leaves a record that still names a backup, never the reverse.
  try {
    unlinkSync(backup);
  } catch (error) {
    return keep(
      `it could not be deleted (${(error as { code?: string }).code ?? error}); the next start tries again`,
    );
  }
  updateMigrationRecord(board.db, { backupDeletedAt: new Date(now).toISOString() });
  return 'deleted';
};
