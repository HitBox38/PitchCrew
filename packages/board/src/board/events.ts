import { currentEventVersion, decodeEvent, type BoardEvent, type Card } from '@pitchcrew/core';
import { jobSourceRevision } from './application-context.ts';
import {
  assertInline,
  decodeStoredEvent,
  encodeBlobs,
  projectedData,
  resolveBlobs,
  type BlobCache,
} from './blobs.ts';
import { inlineEventVersion } from './format.ts';
import { guardLifecycle } from './lifecycle.ts';
import { fixedRead } from './fixed-read.ts';
import type { BoardContext, HistoryEntry } from './types.ts';

const entityById = fixedRead('SELECT json FROM entities WHERE kind = ? AND id = ?');

/** Read the stored projection, including conversation tombstones used for access checks. */
export const findStoredEntity = <T>(
  board: Pick<BoardContext, 'db'>,
  kind: string,
  id: string,
): T | undefined => {
  const row = entityById(board.db).get(kind, id) as { json: string } | undefined;
  return row && (JSON.parse(row.json) as T);
};

export const close = (context: BoardContext): void => {
  context.db.close();
};
export const list = <T>(context: BoardContext, kind: BoardEvent['kind']): T[] => {
  const query =
    kind === 'conversation'
      ? "SELECT json FROM entities WHERE kind = ? AND json_extract(json,'$.deletedAt') IS NULL ORDER BY rowid"
      : 'SELECT json FROM entities WHERE kind = ? ORDER BY rowid';
  return (
    context.db.prepare(query).all(kind) as {
      json: string;
    }[]
  ).map((x) => JSON.parse(x.json) as T);
};
export const get = <T>(context: BoardContext, kind: BoardEvent['kind'], id: string): T => {
  const entity = findStoredEntity<T & { deletedAt?: string }>(context, kind, id);
  if (entity === undefined || (kind === 'conversation' && entity.deletedAt))
    throw new Error(`${kind} not found.`);
  return entity;
};
/**
 * Appends one event and updates its projection in one transaction. A blob-format board stores
 * the event's sub-documents once by digest (v45) and stamps every card with its posting's
 * `sourceRevision`; an inline board writes v44 as before, without one. Markers passed in are
 * resolved: only the event and a run projection's skills keep them. Returns the saved data in full.
 */
export const record = (
  context: BoardContext,
  kind: BoardEvent['kind'],
  data: BoardEvent['data'],
  actor: string,
  message: string,
): BoardEvent => {
  return context.db.transaction(() => {
    guardLifecycle(context, kind, data);
    // A board-read run written again may carry markers: projections and the caller get the data.
    const full = context.format ? resolveBlobs(context, kind, data, `${kind} ${data.id}`) : data;
    // A spread of an older card must never keep its stale revision; inline cards carry none.
    const saved =
      kind !== 'card'
        ? full
        : context.format
          ? { ...full, sourceRevision: jobSourceRevision(full as Card) }
          : withoutRevision(full as Card);
    if (!context.format) assertInline(kind, saved);
    const stored = context.format ? encodeBlobs(context, kind, saved) : saved;
    const event: BoardEvent = {
      id: 0,
      version: context.format ? currentEventVersion : inlineEventVersion,
      kind,
      entityId: data.id,
      data: stored,
      actor,
      message,
      createdAt: new Date().toISOString(),
    };
    const row = context.db
      .prepare('INSERT INTO events(json) VALUES (?)')
      .run(JSON.stringify(event));
    project(context, kind, event.entityId, projectedData(kind, saved, stored));
    return { ...event, id: Number(row.lastInsertRowid), data: saved };
  })();
};
const withoutRevision = ({ sourceRevision: _stale, ...card }: Card) => card;
export const events = (context: BoardContext, limit: number = 100): BoardEvent[] => {
  const cache: BlobCache = new Map();
  return (
    context.db.prepare('SELECT id,json FROM events ORDER BY id DESC LIMIT ?').all(limit) as {
      id: number;
      json: string;
    }[]
  ).map((row) => decodeStoredEvent(context, row, cache));
};
export const history = (
  context: BoardContext,
  entityId: string,
  before: number = Number.MAX_SAFE_INTEGER,
  limit: number = 100,
): BoardEvent[] => {
  const cache: BlobCache = new Map();
  return (
    context.db
      .prepare(
        "SELECT id,json FROM events WHERE json_extract(json,'$.entityId') = ? AND id < ? ORDER BY id DESC LIMIT ?",
      )
      .all(entityId, before, limit) as { id: number; json: string }[]
  ).map((row) => decodeStoredEvent(context, row, cache));
};
// The table id: `record` stores `id: 0` inside the JSON. Same predicate and order as `history`.
const entityHistory = fixedRead(`SELECT id, json_extract(json,'$.kind') AS kind,
  json_extract(json,'$.actor') AS actor, json_extract(json,'$.message') AS message,
  json_extract(json,'$.createdAt') AS createdAt
  FROM events WHERE json_extract(json,'$.entityId') = ? AND id < ? ORDER BY id DESC LIMIT ?`);
/** `history` without event data, projected in SQLite: a job event's data may hold its whole page. */
export const historyEntries = (
  context: Pick<BoardContext, 'db'>,
  entityId: string,
  before: number = Number.MAX_SAFE_INTEGER,
  limit: number = 100,
): HistoryEntry[] => entityHistory(context.db).all(entityId, before, limit) as HistoryEntry[];
/** Test-only replay; a run's projection keeps the skills marker its event stored. */
export const rebuild = (context: BoardContext): void => {
  context.db.transaction(() => {
    context.db.exec('DELETE FROM entities');
    const rows = context.db.prepare('SELECT id,json FROM events ORDER BY id').all() as {
      id: number;
      json: string;
    }[];
    const cache: BlobCache = new Map();
    for (const row of rows) {
      const { kind, entityId, data } = decodeEvent(row.json);
      const saved = resolveBlobs(context, kind, data, `event ${row.id}`, cache);
      project(context, kind, entityId, projectedData(kind, saved, data));
    }
  })();
};

const project = (
  context: BoardContext,
  kind: BoardEvent['kind'],
  entityId: string,
  projection: BoardEvent['data'],
): void => {
  // Keep conversation tombstones so startup migration cannot recreate deleted default chats.
  const data = projection as { deletedAt?: string; threadId?: string };
  if (kind === 'conversation' && data.deletedAt)
    context.db
      .prepare(
        "DELETE FROM entities WHERE kind IN ('message','chat_request','conversation_session') AND json_extract(json,'$.threadId') = ?",
      )
      .run(entityId);
  if (
    kind === 'conversation' ||
    ['message', 'chat_request', 'conversation_session'].includes(kind)
  ) {
    const thread = kind === 'conversation' ? entityId : data.threadId;
    if (
      context.db
        .prepare(
          "SELECT 1 FROM entities WHERE kind='conversation' AND id=? AND json_extract(json,'$.deletedAt') IS NOT NULL",
        )
        .get(thread)
    )
      return;
  }
  if (kind === 'card' && (projection as Card).deletedAt) {
    context.db.prepare('DELETE FROM entities WHERE kind = ? AND id = ?').run('card', entityId);
    return;
  }
  context.db
    .prepare(
      'INSERT INTO entities(kind,id,json) VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET json=excluded.json',
    )
    .run(kind, entityId, JSON.stringify(projection));
};
