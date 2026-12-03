import { fixedRead } from '@pitchcrew/board';
import type Database from 'better-sqlite3';

const dataVersion = fixedRead('PRAGMA data_version');
const eventHead = fixedRead('SELECT max(id) AS id FROM events');

/** Changes only when another connection commits. Read it before the data it guards. */
export const readDataVersion = (db: Database.Database): number =>
  (dataVersion(db).get() as { data_version: number }).data_version;

/** The newest event ID. Events are append-only, so it advances with every recorded change. */
export const readEventHead = (db: Database.Database): number =>
  (eventHead(db).get() as { id: number | null }).id ?? 0;
