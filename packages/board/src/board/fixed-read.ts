import type Database from 'better-sqlite3';

/** Declare a hot query once. SQLite finalizes its statement when the owning connection closes. */
export const fixedRead = (sql: string) => {
  const statements = new WeakMap<Database.Database, Database.Statement>();
  return (db: Database.Database) => {
    let statement = statements.get(db);
    if (!statement) {
      statement = db.prepare(sql);
      statements.set(db, statement);
    }
    return statement;
  };
};
