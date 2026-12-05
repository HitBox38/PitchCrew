import { currentEventVersion } from '@pitchcrew/core';
import type Database from 'better-sqlite3';

/** The open-compatibility stamp from which a board stores sub-documents as blobs (format 1). */
export const blobFormatVersion = 45;
/** The event version, and the highest stamp, a board in the inline format (0) is written with. */
export const inlineEventVersion = 44 as const;
/** 0 keeps every event inline (v44); 1 stores run and card sub-documents as blobs (v45+). */
export type BoardFormat = 0 | 1;

/** The board needs a newer Pitchcrew; nothing was written to it. */
export class BoardFormatError extends Error {
  override name = 'BoardFormatError';
}
/** An event or projection refers to a blob that the board does not hold. */
export class BoardStorageError extends Error {
  override name = 'BoardStorageError';
}
/** The board's files are in a state startup must not guess about; nothing was created. */
export class BoardRecoveryError extends Error {
  override name = 'BoardRecoveryError';
  constructor(
    message: string,
    readonly files: string[],
  ) {
    super(`${message} Files: ${files.join(', ')}.`);
  }
}

export type BoardClass =
  | { kind: 'empty'; stamp: number }
  | { kind: 'board'; format: BoardFormat; stamp: number };

/**
 * Reads the stamp (`user_version`, the newest event version that opened the board) and the
 * schema, writing nothing. A newer stamp is refused first, even on a board with no tables.
 */
export const classifyBoard = (db: Database.Database, filename: string): BoardClass => {
  const stamp = db.pragma('user_version', { simple: true }) as number;
  if (stamp > currentEventVersion)
    throw new BoardFormatError(
      `This board was opened by a newer version of Pitchcrew (board format ${stamp}; this version reads up to ${currentEventVersion}). Install the latest Pitchcrew to open it. Your data stays in its folder.`,
    );
  const tables = new Set(
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map(({ name }) => name),
  );
  if (!tables.size) return { kind: 'empty', stamp };
  const format: BoardFormat = stamp >= blobFormatVersion ? 1 : 0;
  const missing = (format ? ['events', 'entities', 'blobs'] : ['events', 'entities']).filter(
    (table) => !tables.has(table),
  );
  if (missing.length)
    throw new BoardRecoveryError(
      `This board has no ${missing.join(' or ')} table, so Pitchcrew does not open it.`,
      [filename],
    );
  return { kind: 'board', format, stamp };
};

/** The stamp a board of this format is raised to when it opens; never lowered. */
export const formatStamp = (format: BoardFormat) =>
  format ? currentEventVersion : inlineEventVersion;
