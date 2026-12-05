import Database from 'better-sqlite3';
import { decodeStoredEvent, type BlobCache } from '../../src/index.ts';
import { resolveBlobs } from '../../src/board/blobs.ts';

/**
 * A board's decoded events, its records (run skills resolved), turn-activity rows and sequence,
 * read through a read-only connection in either format.
 */
export const readBoard = (filename: string) => {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    const store = { db };
    const cache: BlobCache = new Map();
    const events = (
      db.prepare('SELECT id, json FROM events ORDER BY id').all() as { id: number; json: string }[]
    ).map((row) => JSON.stringify(decodeStoredEvent(store, row, cache)));
    const entities = (
      db.prepare('SELECT rowid, kind, id, json FROM entities ORDER BY rowid').all() as {
        rowid: number;
        kind: string;
        id: string;
        json: string;
      }[]
    ).map((row) =>
      JSON.stringify({
        ...row,
        json:
          row.kind === 'run'
            ? resolveBlobs(store, 'run', JSON.parse(row.json), row.id)
            : JSON.parse(row.json),
      }),
    );
    const checkpoints = db
      .prepare('SELECT rowid, * FROM run_activity_checkpoints ORDER BY rowid')
      .all();
    const sequence = db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all();
    return { events, entities, checkpoints, sequence };
  } finally {
    db.close();
  }
};

export const raw = (filename: string, sql: string, ...params: unknown[]) => {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
};
