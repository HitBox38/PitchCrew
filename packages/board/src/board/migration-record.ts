import Database from 'better-sqlite3';
import { existsSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { blobRefSql, eventBlobPaths } from './blobs.ts';

export const boardFile = 'pitchcrew.db';
export const candidateFile = 'pitchcrew.db.migrating';
export const backupFile = 'pitchcrew.pre-migration.db';
/** How long the pre-migration file is kept after the migrated board was adopted. */
export const backupRetentionMs = 14 * 24 * 60 * 60 * 1000;

/** The `board_migration` row a migrated board carries; it binds the backup to its source. */
export interface MigrationRecord {
  migrationId: string;
  fromFormat: 0;
  toFormat: 1;
  build: string;
  source: { bytes: number; mtimeMs: number; maxEventId: number; events: number; entities: number };
  /** The migrated file's size when it was verified. */
  targetBytes: number | null;
  verifiedAt: string | null;
  adoptedAt: string | null;
  noticeShownAt: string | null;
  backupDeletedAt: string | null;
}

export const migrationTable =
  'CREATE TABLE IF NOT EXISTS board_migration (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)';

export const readMigrationRecord = (db: Database.Database): MigrationRecord | undefined => {
  if (
    !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='board_migration'").get()
  )
    return;
  const row = db.prepare('SELECT json FROM board_migration WHERE id = 1').get() as
    | { json: string }
    | undefined;
  return row && (JSON.parse(row.json) as MigrationRecord);
};

export const updateMigrationRecord = (
  db: Database.Database,
  patch: Partial<MigrationRecord>,
): MigrationRecord | undefined => {
  const record = readMigrationRecord(db);
  if (!record) return;
  const next = { ...record, ...patch };
  db.prepare('UPDATE board_migration SET json = ? WHERE id = 1').run(JSON.stringify(next));
  return next;
};

/** The first open of a migrated board adopts it: retention and the notice count from here. */
export const adoptMigration = (db: Database.Database, now = new Date()) => {
  const record = readMigrationRecord(db);
  if (record && !record.adoptedAt) updateMigrationRecord(db, { adoptedAt: now.toISOString() });
};

/** What the one-time storage notice tells the user after a migration, until acknowledged. */
export interface StorageNotice {
  migrationId: string;
  fromBytes: number;
  toBytes: number;
  backupPath: string | null;
  keptUntil: string;
}

export const storageNotice = (directory: string, db: Database.Database): StorageNotice | null => {
  const record = readMigrationRecord(db);
  if (!record?.adoptedAt || record.noticeShownAt) return null;
  const backupPath = join(directory, backupFile);
  return {
    migrationId: record.migrationId,
    fromBytes: record.source.bytes,
    toBytes: record.targetBytes ?? record.source.bytes,
    backupPath: record.backupDeletedAt || !existsSync(backupPath) ? null : backupPath,
    keptUntil: new Date(Date.parse(record.adoptedAt) + backupRetentionMs).toISOString(),
  };
};

/** Marks the notice shown; returns whether one was waiting. */
export const acknowledgeStorageNotice = (db: Database.Database, now = new Date()) => {
  const record = readMigrationRecord(db);
  if (!record?.adoptedAt || record.noticeShownAt) return false;
  updateMigrationRecord(db, { noticeShownAt: now.toISOString() });
  return true;
};

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
/** "Board compacted: 853 MB → 199 MB. The previous file is kept at … until …." */
export const compactedDetail = (notice: Omit<StorageNotice, 'migrationId'>) =>
  `Board compacted: ${megabytes(notice.fromBytes)} → ${megabytes(notice.toBytes)}.${
    notice.backupPath
      ? ` The previous file is kept at ${notice.backupPath} until ${notice.keptUntil.slice(0, 10)}.`
      : ''
  }`;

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

/**
 * Deletes the pre-migration backup only when the open board is the verified, adopted migration
 * that made it, adopted at least 14 days ago, and the file is still that migration's source: same
 * size and modification time, and the same last event id and event count. The primary must also
 * still be the open file, pass `quick_check`, and hold the stored data of every event's marker,
 * scanned in batches that yield. Anything else keeps the file and logs why once. Files moved
 * aside by a later attempt are never deleted.
 */
export const retainMigrationBackup = async (
  directory: string,
  board: { db: Database.Database; format: number; opened?: { dev: bigint; ino: bigint } },
  now = Date.now(),
  log: (line: string) => void = () => {},
): Promise<RetentionResult> => {
  const backup = join(directory, backupFile);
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
  if (now - Date.parse(record.adoptedAt) < backupRetentionMs) return 'kept';
  const stats = statSync(backup);
  if (stats.size !== record.source.bytes || stats.mtimeMs !== record.source.mtimeMs)
    return keep('it is not the file this board was migrated from');
  const db = new Database(backup, { readonly: true, fileMustExist: true });
  let events: { maxEventId: number | null; events: number };
  try {
    events = db.prepare('SELECT max(id) AS maxEventId, count(*) AS events FROM events').get() as {
      maxEventId: number | null;
      events: number;
    };
  } finally {
    db.close();
  }
  if (
    (events.maxEventId ?? 0) !== record.source.maxEventId ||
    events.events !== record.source.events
  )
    return keep('its events differ from the migration record');
  const primary = (() => {
    try {
      return statSync(join(directory, boardFile), { bigint: true });
    } catch {
      return undefined;
    }
  })();
  if (!board.opened || primary?.dev !== board.opened.dev || primary.ino !== board.opened.ino)
    return keep('the open board is no longer the file at pitchcrew.db');
  if (board.db.pragma('quick_check', { simple: true }) !== 'ok')
    return keep('the board failed its integrity check');
  const first = board.db.prepare(missingReference(firstEvents));
  const next = board.db.prepare(missingReference(nextEvents));
  for (let after: number | undefined; ;) {
    const page = (after === undefined ? first.get() : next.get(after)) as {
      last: number | null;
      missing: number | null;
    };
    if (page.missing !== null)
      return keep(`the board is missing stored data for event ${page.missing}`);
    if (page.last === null) break;
    after = page.last;
    await new Promise((resolve) => setImmediate(resolve));
    if (!board.db.open) return keep('the board closed before its check finished');
  }
  // Unlink first: an interruption leaves a record that still names a backup, never the reverse.
  unlinkSync(backup);
  updateMigrationRecord(board.db, { backupDeletedAt: new Date(now).toISOString() });
  return 'deleted';
};
