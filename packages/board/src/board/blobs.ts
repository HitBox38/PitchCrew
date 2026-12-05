import { decodeEvent, type BlobRef, type BoardEvent, type Run, type Skill } from '@pitchcrew/core';
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { fixedRead } from './fixed-read.ts';
import { BoardStorageError } from './format.ts';

/** A board, or a migration's target; an inline (format 0) board's marker-shaped values stay data. */
type Store = { db: Database.Database; format?: number };
/** Blob text by digest, for callers that resolve many events in one read. */
export type BlobCache = Map<string, string>;
type Path = readonly string[];

/** Where each kind keeps the sub-documents a blob-format board stores once by digest. */
const blobPaths: Partial<Record<BoardEvent['kind'], readonly Path[]>> = {
  run: [
    ['configuration', 'role'],
    ['configuration', 'skills'],
  ],
  card: [['packet'], ['formAssessments']],
};
const skillsPath: Path = ['configuration', 'skills'];

const digestPattern = /^[0-9a-f]{64}$/;
/** Exactly `{"blob":"<64 lowercase hex>"}`: one key, nothing else. */
export const isBlobRef = (value: unknown): value is BlobRef =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === 1 &&
  typeof (value as { blob?: unknown }).blob === 'string' &&
  digestPattern.test((value as BlobRef).blob);

/**
 * SQL for `isBlobRef` of the value at `path` in `json` (1 or 0): only a 64-hex `blob` key. Pass a
 * qualified column or a parameter: a bare `json` names json_each's own column.
 */
export const blobRefSql = (json: string, path: string) =>
  `coalesce(json_type(${json},'${path}') = 'object' AND (SELECT count(*) FROM json_each(${json},'${path}')) = 1
    AND json_type(${json},'${path}.blob') = 'text' AND length(json_extract(${json},'${path}.blob')) = 64
    AND json_extract(${json},'${path}.blob') NOT GLOB '*[^0-9a-f]*', 0)`;

/** Every kind's marker paths as JSON paths into a stored event. */
export const eventBlobPaths = Object.entries(blobPaths).flatMap(([kind, paths]) =>
  paths.map((path) => ({ kind, path: `$.data.${path.join('.')}` })),
);

const blobText = fixedRead('SELECT json FROM blobs WHERE digest = ?');
const storeBlob = fixedRead('INSERT OR IGNORE INTO blobs(digest, json) VALUES (?, ?)');

const valueAt = (data: unknown, path: Path): unknown => {
  let value = data;
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
};
/** A copy along `path` with its value replaced; the same object when nothing changes. */
const replaceAt = <T>(data: T, path: Path, replace: (value: unknown) => unknown): T => {
  const [key, ...rest] = path;
  if (key === undefined) return replace(data) as T;
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, key))
    return data;
  const current = (data as Record<string, unknown>)[key];
  const next = replaceAt(current, rest, replace);
  return next === current ? data : { ...data, [key]: next };
};
const nonEmpty = (value: unknown) =>
  Array.isArray(value)
    ? value.length > 0
    : !!value && typeof value === 'object' && Object.keys(value).length > 0;

const readBlob = (store: Store, digest: string, where: string, cache?: BlobCache): string => {
  const cached = cache?.get(digest);
  if (cached !== undefined) return cached;
  const row = blobText(store.db).get(digest) as { json: string } | undefined;
  if (!row) throw new BoardStorageError(`The board is missing the stored data for ${where}.`);
  cache?.set(digest, row.json);
  return row.json;
};

const toMarker = (store: Store, value: unknown, where: string): unknown => {
  if (isBlobRef(value)) {
    // A board-read run written again keeps its marker; one with no stored data is a bug.
    readBlob(store, value.blob, where);
    return value;
  }
  if (!nonEmpty(value)) return value;
  const text = JSON.stringify(value);
  const digest = createHash('sha256').update(text).digest('hex');
  storeBlob(store.db).run(digest, text);
  return { blob: digest };
};

/** The stored form of event data: non-empty sub-documents become markers. Never mutates `data`. */
export const encodeBlobs = <T>(store: Store, kind: BoardEvent['kind'], data: T): T => {
  let stored = data;
  for (const path of blobPaths[kind] ?? [])
    stored = replaceAt(stored, path, (value) =>
      toMarker(store, value, `${kind} ${path.join('.')}`),
    );
  return stored;
};

/** An inline-format board never holds markers; one reaching a write is a bug. */
export const assertInline = (kind: BoardEvent['kind'], data: unknown) => {
  for (const path of blobPaths[kind] ?? [])
    if (isBlobRef(valueAt(data, path)))
      throw new BoardStorageError(
        `A ${kind} with stored data (${path.join('.')}) cannot be saved to a board in the inline format.`,
      );
};

/**
 * What a projection keeps: the full data, except that a run keeps the skills marker of its
 * stored event, since only skill readers need that snapshot.
 */
export const projectedData = <T>(kind: BoardEvent['kind'], saved: T, stored: T): T =>
  kind === 'run' ? replaceAt(saved, skillsPath, () => valueAt(stored, skillsPath)) : saved;

/** Event data with every marker at the kind's paths replaced by its sub-document. */
export const resolveBlobs = <T>(
  store: Store,
  kind: BoardEvent['kind'],
  data: T,
  where: string,
  cache?: BlobCache,
): T => {
  if (store.format === 0) return data;
  let resolved = data;
  for (const path of blobPaths[kind] ?? [])
    resolved = replaceAt(resolved, path, (value) =>
      isBlobRef(value)
        ? JSON.parse(readBlob(store, value.blob, `${where} at data.${path.join('.')}`, cache))
        : value,
    );
  return resolved;
};

/** `decodeEvent` plus marker resolution, in any version, with the row id overlaid. */
export const decodeStoredEvent = (
  store: Store,
  row: { id: number; json: string },
  cache?: BlobCache,
): BoardEvent => {
  const event = decodeEvent(row.json);
  return {
    ...event,
    id: row.id,
    data: resolveBlobs(store, event.kind, event.data, `event ${row.id}`, cache),
  };
};

/** One SQL-selected sub-document (JSON text) that may be a marker. */
export const resolveStoredValue = (store: Store, text: string, where: string): unknown => {
  const value: unknown = JSON.parse(text);
  return store.format !== 0 && isBlobRef(value)
    ? JSON.parse(readBlob(store, value.blob, where))
    : value;
};

/** A run's launch skills, whether its projection holds them inline or as a marker. */
export const runSkills = (store: Store, run: Run, cache?: BlobCache): Skill[] => {
  const skills = run.configuration?.skills;
  if (!skills) return [];
  if (store.format === 0 || !isBlobRef(skills)) return skills as Skill[];
  return JSON.parse(
    readBlob(store, skills.blob, `run ${run.id} at configuration.skills`, cache),
  ) as Skill[];
};
