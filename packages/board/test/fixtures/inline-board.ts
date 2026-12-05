import Database from 'better-sqlite3';

/** The schema every board had before blobs: what a not-yet-migrated board holds. */
const inlineSchema = `CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL);
  CREATE TABLE entities (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(kind,id));
  CREATE INDEX entities_kind ON entities(kind);
  CREATE INDEX events_entity_id ON events(json_extract(json,'$.entityId'));
  CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END;
  CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END;`;

/**
 * Writes an inline-format board as a build before blobs left it: the old tables, in WAL, stamped
 * `stamp` (0 before stamps existed, 44 from C2). `fill` runs on the open connection.
 */
export const writeInlineBoard = (
  filename: string,
  stamp = 44,
  fill: (db: Database.Database) => void = () => {},
) => {
  const db = new Database(filename);
  try {
    db.pragma('journal_mode = WAL');
    db.exec(inlineSchema);
    db.pragma(`user_version = ${stamp}`);
    fill(db);
  } finally {
    db.close();
  }
};
