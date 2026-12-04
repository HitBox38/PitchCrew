import { currentEventVersion, type BoardEvent } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { consumeApproval, decideApproval, requestApproval } from './approvals.ts';
import { createCard, crewMove, hasActiveRun, move, updateCard } from './cards.ts';
import { close, events, get, history, historyEntries, list, rebuild, record } from './events.ts';
import { lifecycleMode } from './lifecycle.ts';
import { seedRoles } from './roles.ts';
import { defaultInstructionStatuses } from './default-instructions.ts';
import type { BoardContext } from './types.ts';

export const createBoardContext = (filename: string): BoardContext => {
  const context: BoardContext = {
    filename,
    db: new Database(filename),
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

  // The board keeps the newest event version that opened it; an older build refuses it before
  // anything writes, even the journal mode, because it cannot decode that version's events.
  const format = context.db.pragma('user_version', { simple: true }) as number;
  if (format > currentEventVersion) {
    context.db.close();
    throw new Error(
      `This board was opened by a newer version of Pitchcrew (board format ${format}; this version reads up to ${currentEventVersion}). Install the latest Pitchcrew to open it. Your data stays in its folder.`,
    );
  }
  context.db.pragma('journal_mode = WAL');
  context.db.pragma('busy_timeout = 5000');
  if (format < currentEventVersion) context.db.pragma(`user_version = ${currentEventVersion}`);
  context.db
    .exec(`CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entities (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(kind,id));
      -- A single-column kind index is ordered by implicit rowid within each kind. The
      -- (kind,id) primary key instead requires sorting every matching JSON document.
      CREATE INDEX IF NOT EXISTS entities_kind ON entities(kind);
      CREATE INDEX IF NOT EXISTS entities_queue_status ON entities(kind,json_extract(json,'$.status')) WHERE kind='run' OR kind='task';
      CREATE INDEX IF NOT EXISTS entities_run_admission ON entities(id,json_extract(json,'$.status'),json_extract(json,'$.roleId')) WHERE kind='run';
      CREATE INDEX IF NOT EXISTS entities_pending_participant ON entities(json_extract(json,'$.sourceThreadId'),json_extract(json,'$.roleId')) WHERE kind='user_input' AND json_extract(json,'$.status')='pending';
      CREATE INDEX IF NOT EXISTS entities_thread ON entities(kind,json_extract(json,'$.threadId')) WHERE kind='message' OR kind='run';
      CREATE INDEX IF NOT EXISTS entities_run_card ON entities(kind,json_extract(json,'$.cardId')) WHERE kind='run';
      CREATE INDEX IF NOT EXISTS entities_run_review ON entities(kind,json_extract(json,'$.deepReviewId')) WHERE kind='run';
      CREATE UNIQUE INDEX IF NOT EXISTS entities_chat_submission ON entities(json_extract(json,'$.threadId'),json_extract(json,'$.submission.id')) WHERE kind='chat_request';
      CREATE INDEX IF NOT EXISTS entities_chat_request_order ON entities(kind,json_extract(json,'$.order')) WHERE kind='chat_request' AND json_type(json,'$.order') IN ('integer','real');
      -- Legacy text orders, normally none; decimal ones still sort as numbers in their lane.
      CREATE INDEX IF NOT EXISTS entities_chat_request_text_order ON entities(kind) WHERE kind='chat_request' AND json_type(json,'$.order')='text';
      CREATE INDEX IF NOT EXISTS entities_deep_review_card ON entities(kind,json_extract(json,'$.cardId')) WHERE kind='deep_review';
      CREATE INDEX IF NOT EXISTS entities_review_parent ON entities(kind,json_extract(json,'$.reviewId')) WHERE kind='review_subagent';
      CREATE INDEX IF NOT EXISTS events_entity_id ON events(json_extract(json,'$.entityId'));
      CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END;
      CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END;`);
  return context;
};
