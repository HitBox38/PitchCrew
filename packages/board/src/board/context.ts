import type { BoardEvent } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { consumeApproval, decideApproval, requestApproval } from './approvals.ts';
import { createCard, crewMove, hasActiveRun, move, updateCard } from './cards.ts';
import { close, events, get, history, historyEntries, list, rebuild, record } from './events.ts';
import { lifecycleMode } from './lifecycle.ts';
import { seedRoles } from './roles.ts';
import { defaultInstructionStatuses } from './default-instructions.ts';
import { classifyBoard, formatStamp, type BoardClass, type BoardFormat } from './format.ts';
import { adoptMigration } from './migration-record.ts';
import { boardIndexes, boardTables, boardTriggers } from './schema.ts';
import type { BoardContext } from './types.ts';

export const createBoardContext = (filename: string): BoardContext => {
  const db = new Database(filename);
  let board: BoardClass;
  try {
    // A newer board is refused before anything writes, even the journal mode: this build could
    // not decode its events.
    board = classifyBoard(db, filename);
  } catch (error) {
    db.close();
    throw error;
  }
  const format: BoardFormat = board.kind === 'empty' ? 1 : board.format;
  const context: BoardContext = {
    filename,
    db,
    format,
    lifecycleMode: lifecycleMode(),
    lifecycleReports: new Set(),

    close: (...args) => close(context, ...args),
    list: <T>(kind: BoardEvent['kind']) => list<T>(context, kind),
    get: <T>(kind: BoardEvent['kind'], id: string) => get<T>(context, kind, id),
    record: (...args) => record(context, ...args),
    events: (...args) => events(context, ...args),
    history: (...args) => history(context, ...args),
    historyEntries: (...args) => historyEntries(context, ...args),
    rebuild: (...args) => rebuild(context, ...args),
    createCard: (...args) => createCard(context, ...args),
    updateCard: (...args) => updateCard(context, ...args),
    move: (...args) => move(context, ...args),
    crewMove: (...args) => crewMove(context, ...args),
    requestApproval: (...args) => requestApproval(context, ...args),
    decideApproval: (...args) => decideApproval(context, ...args),
    consumeApproval: (...args) => consumeApproval(context, ...args),
    hasActiveRun: (...args) => hasActiveRun(context, ...args),
    seedRoles: (...args) => seedRoles(context, ...args),
    defaultInstructionStatuses: () => defaultInstructionStatuses(context),
  };
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  // A fresh board gets the blob-format schema and stamp together. An inline board is stamped 44
  // at most, so a build that predates blobs still opens it.
  db.transaction(() => {
    db.exec(boardTables);
    for (const statement of [...boardIndexes(format), ...boardTriggers]) db.exec(statement);
    if (board.stamp < formatStamp(format)) db.pragma(`user_version = ${formatStamp(format)}`);
    if (format) adoptMigration(db);
  })();
  return context;
};
