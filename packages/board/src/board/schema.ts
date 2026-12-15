import type { BoardFormat } from './format.ts';

/** Every board's tables, in both formats. Older builds ignore `blobs`. */
export const boardTables = `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS entities (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(kind,id));
  CREATE TABLE IF NOT EXISTS blobs (digest TEXT PRIMARY KEY, json TEXT NOT NULL);`;

const entityIndexes = [
  // A single-column kind index is ordered by implicit rowid within each kind. The
  // (kind,id) primary key instead requires sorting every matching JSON document.
  'CREATE INDEX IF NOT EXISTS entities_kind ON entities(kind)',
  "CREATE INDEX IF NOT EXISTS entities_queue_status ON entities(kind,json_extract(json,'$.status')) WHERE kind='run' OR kind='task'",
  "CREATE INDEX IF NOT EXISTS entities_run_admission ON entities(id,json_extract(json,'$.status'),json_extract(json,'$.roleId')) WHERE kind='run'",
  "CREATE INDEX IF NOT EXISTS entities_pending_participant ON entities(json_extract(json,'$.sourceThreadId'),json_extract(json,'$.roleId')) WHERE kind='user_input' AND json_extract(json,'$.status')='pending'",
  "CREATE INDEX IF NOT EXISTS entities_thread ON entities(kind,json_extract(json,'$.threadId')) WHERE kind='message' OR kind='run'",
  "CREATE INDEX IF NOT EXISTS entities_run_card ON entities(kind,json_extract(json,'$.cardId')) WHERE kind='run'",
  "CREATE INDEX IF NOT EXISTS entities_run_review ON entities(kind,json_extract(json,'$.deepReviewId')) WHERE kind='run'",
  "CREATE UNIQUE INDEX IF NOT EXISTS entities_chat_submission ON entities(json_extract(json,'$.threadId'),json_extract(json,'$.submission.id')) WHERE kind='chat_request'",
  "CREATE INDEX IF NOT EXISTS entities_external_answer_chain ON entities(json_extract(json,'$.rootRunId')) WHERE kind='chat_request' AND json_extract(json,'$.external')=1 AND json_extract(json,'$.userInputId') IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS entities_relayed_message ON entities(json_extract(json,'$.messageId')) WHERE kind='chat_request' AND (json_extract(json,'$.external')=1 OR json_extract(json,'$.fromHandoff')=1)",
  "CREATE INDEX IF NOT EXISTS entities_chat_request_order ON entities(kind,json_extract(json,'$.order')) WHERE kind='chat_request' AND json_type(json,'$.order') IN ('integer','real')",
  // Legacy text orders, normally none; decimal ones still sort as numbers in their lane.
  "CREATE INDEX IF NOT EXISTS entities_chat_request_text_order ON entities(kind) WHERE kind='chat_request' AND json_type(json,'$.order')='text'",
  "CREATE INDEX IF NOT EXISTS entities_deep_review_card ON entities(kind,json_extract(json,'$.cardId')) WHERE kind='deep_review'",
  "CREATE INDEX IF NOT EXISTS entities_review_parent ON entities(kind,json_extract(json,'$.reviewId')) WHERE kind='review_subagent'",
];

/**
 * The blob format replaces `events_entity_id` with a covering index: Activity's history entries
 * read from it alone, and its leading entity id serves every per-entity event read. Inline boards
 * never build it at startup, which would stall an unannounced open.
 */
const eventIndex = (format: BoardFormat) =>
  format
    ? `CREATE INDEX IF NOT EXISTS events_entity_history ON events(json_extract(json,'$.entityId'), id,
    json_extract(json,'$.kind'), json_extract(json,'$.actor'),
    json_extract(json,'$.message'), json_extract(json,'$.createdAt'))`
    : "CREATE INDEX IF NOT EXISTS events_entity_id ON events(json_extract(json,'$.entityId'))";

/** One statement each, so a migration can yield between them. */
export const boardIndexes = (format: BoardFormat) => [...entityIndexes, eventIndex(format)];

export const boardTriggers = [
  "CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END",
  "CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Events are append-only'); END",
  "CREATE TRIGGER IF NOT EXISTS blobs_no_update BEFORE UPDATE ON blobs BEGIN SELECT RAISE(ABORT,'Stored data is append-only'); END",
  "CREATE TRIGGER IF NOT EXISTS blobs_no_delete BEFORE DELETE ON blobs BEGIN SELECT RAISE(ABORT,'Stored data is append-only'); END",
];
