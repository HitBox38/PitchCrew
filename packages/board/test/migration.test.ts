import { currentEventVersion, type Run } from '@pitchcrew/core';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  Board,
  isBlobRef,
  prepareBoard,
  readMigrationRecord,
  runSkills,
  type MigrationRecord,
} from '../src/index.ts';
import { inlineVersionedEvents } from './fixtures/historical-events.ts';
import { fixtureSkills, writeLegacyBoard } from './fixtures/legacy-board.ts';
import { packet } from './fixtures/packet.ts';
import { raw, readBoard } from './fixtures/read-board.ts';

const directories: string[] = [];
const boards: Board[] = [];
afterEach(() => {
  for (const board of boards.splice(0)) board.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const setup = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-migration-'));
  directories.push(directory);
  const board = join(directory, 'pitchcrew.db');
  return {
    directory,
    board,
    backup: join(directory, 'pitchcrew.pre-migration.db'),
    facts: writeLegacyBoard(board),
  };
};
const open = (filename: string) => {
  const board = new Board(filename);
  boards.push(board);
  return board;
};
const build = () => 'fixture-build';

it('migrates an inline board to identical decoded events, records, side tables and sequence', async () => {
  const { directory, board, backup, facts } = setup();
  expect(existsSync(`${board}-wal`)).toBe(true);
  const before = readBoard(board);
  const reports: [string, number][] = [];
  const result = await prepareBoard(directory, {
    build,
    report: (detail, progress) => reports.push([detail, progress]),
  });
  expect(result).toMatchObject({ kind: 'migrated', backupPath: backup });
  for (const leftover of ['.migrating', '-wal', '-shm', '-journal', '.migrating-journal'])
    expect(existsSync(board + leftover)).toBe(false);
  expect(existsSync(join(directory, 'migration-attempt.json'))).toBe(false);

  expect(readBoard(board)).toEqual(before);
  expect(readBoard(backup)).toEqual(before);
  expect(raw(board, 'PRAGMA user_version')).toEqual([{ user_version: currentEventVersion }]);
  expect(raw(backup, 'PRAGMA user_version')).toEqual([{ user_version: 44 }]);
  expect(before.sequence).toContainEqual({ name: 'events', seq: facts.sequence });
  expect(before.checkpoints).toHaveLength(2);

  // Only run and card sub-documents changed; every other row kept its bytes.
  const rows = (file: string) =>
    raw(file, 'SELECT id, json FROM events ORDER BY id') as { id: number; json: string }[];
  const old = rows(backup);
  const migrated = rows(board);
  expect(migrated.map((row) => row.id)).toEqual(old.map((row) => row.id));
  let encoded = 0;
  for (const [index, row] of migrated.entries()) {
    const kind = (JSON.parse(old[index]!.json) as { kind: string }).kind;
    if (row.json === old[index]!.json) continue;
    expect(['run', 'card']).toContain(kind);
    encoded++;
  }
  expect(encoded).toBeGreaterThan(inlineVersionedEvents.length);
  const [{ blobs }] = raw(board, 'SELECT count(*) AS blobs FROM blobs') as { blobs: number }[];
  expect(blobs).toBeGreaterThan(0);
  expect(blobs).toBeLessThan(encoded);
  const escaped = migrated.find((row) => row.json.includes('"escaped-card"'))!;
  expect(old.find((row) => row.id === escaped.id)!.json).toContain('\\/');
  expect(JSON.parse(escaped.json).data.packet).toEqual({ blob: expect.any(String) });
  expect(before.events.find((event) => event.includes('"escaped-card"'))).toContain(
    '"url":"https://jobs.example.test/a/b"',
  );

  const names = (raw(board, 'SELECT name FROM sqlite_master') as { name: string }[]).map(
    ({ name }) => name,
  );
  for (const name of [
    'events_no_update',
    'events_no_delete',
    'blobs_no_update',
    'blobs_no_delete',
    'events_entity_history',
    'entities_chat_submission',
    'board_migration',
    'sqlite_autoindex_run_activity_checkpoints_1',
  ])
    expect(names).toContain(name);
  expect(names).not.toContain('events_entity_id');

  const [{ json }] = raw(board, 'SELECT json FROM board_migration') as { json: string }[];
  const record = JSON.parse(json) as MigrationRecord;
  expect(record).toMatchObject({
    fromFormat: 0,
    toFormat: 1,
    build: 'fixture-build',
    adoptedAt: null,
    noticeShownAt: null,
    backupDeletedAt: null,
    source: { events: old.length, maxEventId: old.at(-1)!.id, entities: before.entities.length },
  });
  expect(record.verifiedAt).toEqual(expect.any(String));

  const details = [...new Set(reports.map(([detail]) => detail))];
  expect(details).toEqual([
    'Preparing',
    'Reading',
    'Copying events',
    'Copying records',
    'Building indexes',
    'Checking',
    'Finishing',
    'Switching',
  ]);
  for (const [index, [, progress]] of reports.entries())
    expect(progress).toBeGreaterThanOrEqual(reports[index - 1]?.[1] ?? 0);
});

it('continues ids, adopts the migration and keeps approvals, skills and deletions', async () => {
  const { directory, board: filename, facts } = setup();
  await prepareBoard(directory, { build });
  const board = open(filename);
  expect(board.format).toBe(1);
  expect(readMigrationRecord(board.db)?.adoptedAt).toEqual(expect.any(String));

  const run = board.get<Run>('run', facts.runId);
  expect(isBlobRef(run.configuration?.skills)).toBe(true);
  expect(runSkills(board, run)).toEqual(fixtureSkills);
  expect(board.history(facts.runId)[0]!.data).toMatchObject({
    configuration: { skills: fixtureSkills },
  });

  expect(() =>
    board.consumeApproval(facts.consumed.id, facts.consumed.cardId, facts.consumed.digest),
  ).toThrow('unused approval');
  board.decideApproval(facts.pending.id, true);
  expect(
    board.consumeApproval(facts.pending.id, facts.pending.cardId, facts.pending.digest),
  ).toEqual(packet);

  expect(() => board.get('card', facts.deletedCardId)).toThrow();
  expect(
    raw(
      filename,
      "SELECT json_extract(json,'$.deletedAt') AS deleted FROM entities WHERE id = ?",
      facts.tombstoneId,
    ),
  ).toEqual([{ deleted: expect.any(String) }]);
  const next = board.record('run', { ...run, id: 'after-migration' }, 'writer', 'Started');
  expect(next.id).toBeGreaterThan(facts.sequence);
  expect(next.id).toBe(
    (raw(filename, "SELECT seq FROM sqlite_sequence WHERE name='events'") as { seq: number }[])[0]!
      .seq,
  );
});

it('replays migrated events to the same records as the original', async () => {
  const { directory, board: filename, backup } = setup();
  await prepareBoard(directory, { build });
  const original = join(directory, 'original.db');
  copyFileSync(backup, original);
  const rebuilt = (file: string) => {
    const board = open(file);
    board.rebuild();
    board.close();
    boards.splice(boards.indexOf(board), 1);
    return readBoard(file).entities.map((entity) => {
      const { rowid: _rowid, ...rest } = JSON.parse(entity) as { rowid: number };
      return rest;
    });
  };
  const expected = rebuilt(original);
  expect(expected.length).toBeGreaterThan(inlineVersionedEvents.length);
  expect(rebuilt(filename)).toEqual(expected);
});

it('reads a card saved at every event version 1–44 after migration', async () => {
  const { directory, board: filename } = setup();
  await prepareBoard(directory, { build });
  const board = open(filename);
  for (const fixture of inlineVersionedEvents) {
    const [event] = board.history(fixture.entityId);
    expect(event).toMatchObject({ version: fixture.version, data: fixture.data });
  }
});
