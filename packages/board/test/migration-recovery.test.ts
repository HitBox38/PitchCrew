import { currentEventVersion } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Board,
  BoardFormatError,
  BoardRecoveryError,
  prepareBoard,
  resolveStoredValue,
  type MigrationStep,
  type PrepareBoardOptions,
} from '../src/index.ts';
import { writeLegacyBoard } from './fixtures/legacy-board.ts';
import { raw, readBoard } from './fixtures/read-board.ts';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const folder = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-recovery-'));
  directories.push(directory);
  return {
    directory,
    board: join(directory, 'pitchcrew.db'),
    candidate: join(directory, 'pitchcrew.db.migrating'),
    backup: join(directory, 'pitchcrew.pre-migration.db'),
    attempt: join(directory, 'migration-attempt.json'),
    failure: join(directory, 'migration-failure.json'),
  };
};
const legacy = () => {
  const paths = folder();
  writeLegacyBoard(paths.board);
  return { ...paths, before: readBoard(paths.board) };
};
const prepare = (directory: string, options: Partial<PrepareBoardOptions> = {}) =>
  prepareBoard(directory, { build: () => 'build-a', ...options });
const fault = (code: string) => Object.assign(new Error(`Injected ${code}`), { code });
const stamp = (file: string) =>
  (raw(file, 'PRAGMA user_version') as { user_version: number }[])[0]!.user_version;
const same = (left: string, right: string) => {
  const a = statSync(left, { bigint: true });
  const b = statSync(right, { bigint: true });
  return a.dev === b.dev && a.ino === b.ino;
};
/** After a skip, the original is unchanged at the board path and nothing derived remains. */
const expectUntouched = (paths: ReturnType<typeof legacy>) => {
  expect(existsSync(paths.candidate)).toBe(false);
  expect(existsSync(paths.backup)).toBe(false);
  expect(existsSync(paths.attempt)).toBe(false);
  expect(stamp(paths.board)).toBe(44);
  expect(readBoard(paths.board)).toEqual(paths.before);
};
const expectMigrated = async (paths: ReturnType<typeof legacy>, options = {}) => {
  expect(await prepare(paths.directory, options)).toMatchObject({ kind: 'migrated' });
  expect(stamp(paths.board)).toBe(currentEventVersion);
  expect(readBoard(paths.board)).toEqual(paths.before);
  expect(readBoard(paths.backup)).toEqual(paths.before);
  expect(existsSync(paths.candidate)).toBe(false);
};

describe('recovery table', () => {
  it('leaves a fresh install to the first open when no board, candidate or backup exists', async () => {
    const paths = folder();
    expect(await prepare(paths.directory)).toEqual({ kind: 'fresh' });
    // Onboarding tells a new install from an upgrade by the board file, so nothing is created yet.
    expect(readdirSync(paths.directory)).toEqual([]);
    new Board(paths.board).close();
    expect(stamp(paths.board)).toBe(currentEventVersion);
  });

  it.each([
    ['a candidate', 'candidate'],
    ['a backup', 'backup'],
  ] as const)('refuses a missing board beside %s and creates nothing', async (_label, file) => {
    const paths = folder();
    writeFileSync(paths[file], 'leftover');
    const error = await prepare(paths.directory).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BoardRecoveryError);
    expect((error as BoardRecoveryError).files).toEqual([paths.board, paths[file]]);
    expect(existsSync(paths.board)).toBe(false);
    expect(readFileSync(paths[file], 'utf8')).toBe('leftover');
  });

  it.each([
    ['a candidate', 'candidate'],
    ['a backup', 'backup'],
  ] as const)('refuses an empty board beside %s and leaves it unchanged', async (_label, file) => {
    const paths = folder();
    writeFileSync(paths.board, '');
    writeFileSync(paths[file], 'leftover');
    await expect(prepare(paths.directory)).rejects.toBeInstanceOf(BoardRecoveryError);
    expect(statSync(paths.board).size).toBe(0);
  });

  it('creates the tables in an empty board with no migration files; only an absent one is fresh', async () => {
    const paths = folder();
    writeFileSync(paths.board, '');
    expect(await prepare(paths.directory)).toEqual({ kind: 'current' });
    expect(stamp(paths.board)).toBe(currentEventVersion);
    new Board(paths.board, { existing: true }).close();
  });

  it.each([
    ['a missing', (file: string) => unlinkSync(file)],
    ['an empty', (file: string) => writeFileSync(file, '')],
  ] as const)(
    'an existing-board open refuses %s file, naming the backup, and writes nothing',
    (label, lose) => {
      const paths = folder();
      new Board(paths.board).close();
      writeFileSync(paths.backup, 'backup');
      lose(paths.board);
      const error = (() => {
        try {
          new Board(paths.board, { existing: true }).close();
        } catch (caught) {
          return caught;
        }
      })();
      expect(error).toBeInstanceOf(BoardRecoveryError);
      expect((error as BoardRecoveryError).files).toEqual([paths.board, paths.backup]);
      expect(existsSync(paths.board) ? statSync(paths.board).size : -1).toBe(
        label === 'an empty' ? 0 : -1,
      );
    },
  );

  it('removes a leftover candidate and backup link of an inline board, then migrates', async () => {
    const paths = legacy();
    writeFileSync(paths.candidate, 'partial');
    writeFileSync(`${paths.candidate}-journal`, 'partial');
    linkSync(paths.board, paths.backup);
    await expectMigrated(paths);
    expect(existsSync(`${paths.candidate}-journal`)).toBe(false);
  });

  it('moves an older backup aside, never replacing or deleting it', async () => {
    const paths = legacy();
    writeFileSync(paths.backup, 'older backup');
    await expectMigrated(paths);
    const aside = readdirSync(paths.directory).filter((name) =>
      /^pitchcrew\.pre-migration\.\d{8}T\d{6}Z\.db$/.test(name),
    );
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(paths.directory, aside[0]!), 'utf8')).toBe('older backup');
  });

  it('leaves a candidate beside a migrated board, logging it once', async () => {
    const paths = legacy();
    await expectMigrated(paths);
    writeFileSync(paths.candidate, 'leftover');
    const lines: string[] = [];
    expect(await prepare(paths.directory, { log: (line) => lines.push(line) })).toEqual({
      kind: 'current',
    });
    expect(lines).toHaveLength(1);
    expect(readFileSync(paths.candidate, 'utf8')).toBe('leftover');
  });

  it.each([true, false])(
    'refuses a newer board (tables: %s) before writing, leaving migration files',
    async (tables) => {
      const paths = folder();
      const db = new Database(paths.board);
      if (tables) db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, json TEXT)');
      db.pragma(`user_version = ${currentEventVersion + 1}`);
      db.close();
      writeFileSync(paths.candidate, 'leftover');
      const bytes = readFileSync(paths.board);
      await expect(prepare(paths.directory)).rejects.toBeInstanceOf(BoardFormatError);
      expect(readFileSync(paths.board).equals(bytes)).toBe(true);
      expect(readFileSync(paths.candidate, 'utf8')).toBe('leftover');
    },
  );

  it('fails an unreadable board with the open error and leaves migration files', async () => {
    const paths = folder();
    writeFileSync(paths.board, 'not a database file, only fictional text'.repeat(40));
    writeFileSync(paths.candidate, 'leftover');
    writeFileSync(paths.backup, 'leftover');
    const error = await prepare(paths.directory).catch((caught: unknown) => caught);
    expect((error as { code?: string }).code).toBe('SQLITE_NOTADB');
    expect(readFileSync(paths.candidate, 'utf8')).toBe('leftover');
    expect(readFileSync(paths.backup, 'utf8')).toBe('leftover');
  });
});

const boundaries: MigrationStep[] = [
  'checkpoint',
  'journal',
  'link',
  'prefetch',
  'events',
  'entities',
  'tables',
  'sequence',
  'record',
  'index',
  'trigger',
  'verify',
  'seal',
  'stamp',
  'sealed',
];

describe('interruptions', () => {
  it.each(boundaries)(
    'an I/O fault at %s skips cleanly and the next start migrates',
    async (at) => {
      const paths = legacy();
      const result = await prepare(paths.directory, {
        step: (name) => {
          if (name === at) throw fault('EIO');
        },
      });
      expect(result).toMatchObject({ kind: 'skipped', retry: 'next-launch' });
      expectUntouched(paths);
      expect(existsSync(paths.failure)).toBe(false);
      await expectMigrated(paths);
    },
  );

  it.each([
    ['removed', (file: string) => unlinkSync(file)],
    // A new empty file, not a truncation: the backup is still a link to the original.
    [
      'replaced with an empty file',
      (file: string) => {
        unlinkSync(file);
        writeFileSync(file, '');
      },
    ],
  ] as const)(
    'a board %s at the sealed boundary keeps the candidate and backup and raises recovery',
    async (_label, lose) => {
      const paths = legacy();
      const error = await prepare(paths.directory, {
        step: (name) => {
          if (name === 'sealed') lose(paths.board);
        },
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BoardRecoveryError);
      expect((error as BoardRecoveryError).files).toEqual([
        paths.board,
        paths.candidate,
        paths.backup,
      ]);
      expect(stamp(paths.candidate)).toBe(currentEventVersion);
      expect(readBoard(paths.backup)).toEqual(paths.before);
    },
  );

  it('a board another process locks during the cleanup check keeps every file and retries next start', async () => {
    const paths = legacy();
    const locker = new Database(paths.board);
    try {
      const error = await prepare(paths.directory, {
        step: (name) => {
          if (name !== 'sealed') return;
          locker.exec('BEGIN EXCLUSIVE');
          throw fault('SQLITE_IOERR');
        },
      }).catch((caught: unknown) => caught);
      expect(error).not.toBeInstanceOf(BoardRecoveryError);
      expect((error as Error).message).toMatch(/Another process held the board/);
      expect([paths.candidate, paths.backup].every((path) => existsSync(path))).toBe(true);
      // A lock is not a crash: it never counts toward the two-attempt stop limit.
      expect(existsSync(paths.attempt)).toBe(false);
    } finally {
      if (locker.inTransaction) locker.exec('ROLLBACK');
      locker.close();
    }
    expect(await prepare(paths.directory)).toMatchObject({ kind: 'migrated' });
    expect(readBoard(paths.board)).toEqual(paths.before);
  }, 20_000);

  it('a stop cancels before the switch and removes the candidate and backup link', async () => {
    const paths = legacy();
    let stopped = false;
    const result = await prepare(paths.directory, {
      cancelled: () => stopped,
      step: (name) => {
        if (name === 'entities') stopped = true;
      },
    });
    expect(result).toEqual({
      kind: 'skipped',
      reason: 'Pitchcrew is stopping',
      retry: 'next-launch',
    });
    expectUntouched(paths);
  });

  it('a full disk is a transient skip', async () => {
    const paths = legacy();
    const result = await prepare(paths.directory, {
      step: (name) => {
        if (name === 'events') throw fault('SQLITE_FULL');
      },
    });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'next-launch' });
    expectUntouched(paths);
  });

  it('skips when free space is below the board size', async () => {
    const paths = legacy();
    const result = await prepare(paths.directory, { files: { freeBytes: () => 0 } });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'next-launch' });
    expect(stamp(paths.board)).toBe(44);
  });

  it('aborts when the board is written after it was prepared', async () => {
    const paths = legacy();
    let written = false;
    const result = await prepare(paths.directory, {
      step: (name) => {
        if (name !== 'sealed' || written) return;
        written = true;
        const db = new Database(paths.board, { fileMustExist: true });
        try {
          db.prepare('INSERT INTO run_activity_checkpoints(run_id, json) VALUES (?, ?)').run(
            'late-run',
            '{}',
          );
        } finally {
          db.close();
        }
      },
    });
    expect(result).toEqual({
      kind: 'skipped',
      reason: 'the board changed while it was being migrated',
      retry: 'next-launch',
    });
    expect(existsSync(paths.candidate)).toBe(false);
    expect(existsSync(paths.backup)).toBe(false);
    expect(readBoard(paths.board).checkpoints).toHaveLength(3);
  });
});

describe('switch and links', () => {
  it('a failed switch deletes the candidate, removes the link and keeps the board', async () => {
    const paths = legacy();
    const result = await prepare(paths.directory, {
      files: {
        rename: (from, to) => {
          if (to === paths.board) throw fault('EPERM');
          renameSync(from, to);
        },
      },
    });
    expect(result).toEqual({
      kind: 'skipped',
      reason: 'the board file was in use',
      retry: 'next-launch',
    });
    expectUntouched(paths);
    await expectMigrated(paths);
  }, 15_000);

  it('a holder that writes before it lets go during the retries is never overwritten', async () => {
    const paths = legacy();
    let attempts = 0;
    const result = await prepare(paths.directory, {
      files: {
        rename: (from, to) => {
          if (to === paths.board && attempts++ === 0) {
            const db = new Database(paths.board, { fileMustExist: true });
            try {
              db.prepare('INSERT INTO run_activity_checkpoints(run_id, json) VALUES (?, ?)').run(
                'late-run',
                JSON.stringify({ note: 'x'.repeat(8192) }),
              );
            } finally {
              db.close();
            }
            throw fault('EPERM');
          }
          renameSync(from, to);
        },
      },
    });
    expect(result).toEqual({
      kind: 'skipped',
      reason: 'the board changed while it was being migrated',
      retry: 'next-launch',
    });
    expect(attempts).toBe(1);
    expect(stamp(paths.board)).toBe(44);
    expect(readBoard(paths.board).checkpoints).toHaveLength(3);
    expect(existsSync(paths.candidate)).toBe(false);
    expect(existsSync(paths.backup)).toBe(false);
  });

  it('a stop that arrives while the board is held ends the retries without a switch', async () => {
    const paths = legacy();
    let stopped = false;
    const result = await prepare(paths.directory, {
      cancelled: () => stopped,
      files: {
        rename: (from, to) => {
          if (to === paths.board) {
            stopped = true;
            throw fault('EPERM');
          }
          renameSync(from, to);
        },
      },
    });
    expect(result).toEqual({
      kind: 'skipped',
      reason: 'Pitchcrew is stopping',
      retry: 'next-launch',
    });
    expectUntouched(paths);
  });

  it('a folder sync failure after the switch blocks startup, keeps the backup and syncs first next time', async () => {
    const paths = legacy();
    let switched = false;
    const failing = () => {
      if (switched) throw fault('EIO');
    };
    const error = await prepare(paths.directory, {
      files: {
        rename: (from, to) => {
          renameSync(from, to);
          if (to === paths.board) switched = true;
        },
        syncDirectory: failing,
      },
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BoardRecoveryError);
    expect((error as BoardRecoveryError).files).toEqual([paths.board, paths.backup]);
    expect(stamp(paths.board)).toBe(currentEventVersion);
    expect(readBoard(paths.backup)).toEqual(paths.before);
    await expect(
      prepare(paths.directory, { files: { syncDirectory: failing } }),
    ).rejects.toBeInstanceOf(BoardRecoveryError);
    const synced: string[] = [];
    expect(
      await prepare(paths.directory, { files: { syncDirectory: (dir) => synced.push(dir) } }),
    ).toEqual({ kind: 'current' });
    expect(synced).toEqual([paths.directory]);
    expect(readBoard(paths.board)).toEqual(paths.before);
    expect(existsSync(paths.backup)).toBe(true);
  });

  it.runIf(process.platform === 'win32')(
    'a switch onto a board held open by another handle is refused and changes nothing',
    async () => {
      const paths = legacy();
      let holder: Database.Database | undefined;
      const result = await prepare(paths.directory, {
        step: (name) => {
          if (name === 'sealed')
            holder = new Database(paths.board, { readonly: true, fileMustExist: true });
        },
      });
      holder?.close();
      expect(result).toMatchObject({ kind: 'skipped', reason: 'the board file was in use' });
      expectUntouched(paths);
    },
    15_000,
  );

  it('an older backup that cannot be moved aside skips this launch', async () => {
    const paths = legacy();
    writeFileSync(paths.backup, 'older backup');
    const result = await prepare(paths.directory, {
      files: {
        rename: (from, to) => {
          if (from === paths.backup) throw fault('EBUSY');
          renameSync(from, to);
        },
      },
    });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'next-launch' });
    expect(readFileSync(paths.backup, 'utf8')).toBe('older backup');
    expect(stamp(paths.board)).toBe(44);
  });

  it('a candidate that cannot be deleted skips this launch', async () => {
    const paths = legacy();
    writeFileSync(paths.candidate, 'locked');
    const result = await prepare(paths.directory, {
      files: {
        unlink: (path) => {
          if (path === paths.candidate) throw fault('EBUSY');
          unlinkSync(path);
        },
      },
    });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'next-launch' });
    expect(readFileSync(paths.candidate, 'utf8')).toBe('locked');
    expect(stamp(paths.board)).toBe(44);
  });

  it('a link that is not supported is deterministic for this build', async () => {
    const paths = legacy();
    const files = {
      link: () => {
        throw fault('EPERM');
      },
    };
    expect(await prepare(paths.directory, { files })).toEqual({
      kind: 'skipped',
      reason: 'this disk does not support the backup link',
      retry: 'after-update',
    });
    expectUntouched(paths);
    expect(JSON.parse(readFileSync(paths.failure, 'utf8'))).toMatchObject({
      build: 'build-a',
      reason: 'this disk does not support the backup link',
    });
    let linked = false;
    expect(
      await prepare(paths.directory, {
        files: {
          link: (from, to) => {
            linked = true;
            linkSync(from, to);
          },
        },
      }),
    ).toMatchObject({ kind: 'skipped', retry: 'after-update' });
    expect(linked).toBe(false);
    await expectMigrated(paths, { build: () => 'build-b' });
    expect(existsSync(paths.failure)).toBe(false);
  });

  it('any other link error is transient', async () => {
    const paths = legacy();
    const files = {
      link: () => {
        throw fault('EIO');
      },
    };
    expect(await prepare(paths.directory, { files })).toMatchObject({ retry: 'next-launch' });
    expect(existsSync(paths.failure)).toBe(false);
  });

  it('the backup is a hard link to the original until the switch', async () => {
    const paths = legacy();
    let linked = false;
    await prepare(paths.directory, {
      step: (name) => {
        if (name === 'sealed') linked = same(paths.board, paths.backup);
      },
    });
    expect(linked).toBe(true);
    expect(same(paths.board, paths.backup)).toBe(false);
  });
});

describe('retry policy', () => {
  it('records a verification mismatch and retries only after the build changes', async () => {
    const paths = legacy();
    const result = await prepare(paths.directory, {
      step: (name) => {
        if (name !== 'trigger') return;
        const db = new Database(paths.candidate, { fileMustExist: true });
        db.prepare(
          "UPDATE entities SET json = '{}' WHERE rowid = (SELECT min(rowid) FROM entities)",
        ).run();
        db.close();
      },
    });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'after-update' });
    expectUntouched(paths);
    expect(JSON.parse(readFileSync(paths.failure, 'utf8'))).toMatchObject({ build: 'build-a' });
    expect(await prepare(paths.directory)).toMatchObject({ retry: 'after-update' });
    await expectMigrated(paths, { build: () => 'build-b' });
  });

  it('records an event that does not decode with its id', async () => {
    const paths = folder();
    writeLegacyBoard(paths.board);
    const db = new Database(paths.board);
    db.prepare('INSERT INTO events(json) VALUES (?)').run('{"version":99,"kind":"card"}');
    const { id } = db.prepare('SELECT max(id) AS id FROM events').get() as { id: number };
    db.close();
    expect(await prepare(paths.directory)).toMatchObject({ retry: 'after-update' });
    expect(JSON.parse(readFileSync(paths.failure, 'utf8'))).toMatchObject({ eventId: id });
  });

  it('stops after two unfinished attempts on one build and stays readable by older builds', async () => {
    const paths = legacy();
    writeFileSync(paths.attempt, JSON.stringify({ build: 'build-a', unfinished: 2 }));
    expect(await prepare(paths.directory)).toEqual({
      kind: 'skipped',
      reason: 'it stopped twice without finishing',
      retry: 'after-update',
    });
    expect(existsSync(paths.attempt)).toBe(false);
    for (let open = 0; open < 2; open++) new Board(paths.board).close();
    expect(stamp(paths.board)).toBe(44);
    expect(
      raw(paths.board, "SELECT max(json_extract(json,'$.version')) AS version FROM events"),
    ).toEqual([{ version: 44 }]);
  });

  it('keeps the attempt record when the permanent failure cannot be written', async () => {
    const paths = legacy();
    writeFileSync(paths.attempt, JSON.stringify({ build: 'build-a', unfinished: 2 }));
    const result = await prepare(paths.directory, {
      files: {
        rename: (from, to) => {
          if (to === paths.failure) throw fault('EIO');
          renameSync(from, to);
        },
      },
    });
    expect(result).toMatchObject({ kind: 'skipped', retry: 'after-update' });
    expect(JSON.parse(readFileSync(paths.attempt, 'utf8'))).toEqual({
      build: 'build-a',
      unfinished: 2,
    });
    expect(
      readdirSync(paths.directory).filter((name) => name.startsWith('migration-failure')),
    ).toEqual([]);
    // The surviving attempt record still stops this build, and the next write lands.
    expect(await prepare(paths.directory)).toMatchObject({ retry: 'after-update' });
    expect(JSON.parse(readFileSync(paths.failure, 'utf8'))).toMatchObject({ build: 'build-a' });
    expect(existsSync(paths.attempt)).toBe(false);
  });

  it('refuses a legacy value shaped like a stored reference, even when its digest was stored', async () => {
    const paths = legacy();
    const db = new Database(paths.board);
    const earlier = db
      .prepare(
        "SELECT json FROM events WHERE json_extract(json,'$.kind') = 'card' AND json_type(json,'$.data.packet') = 'object' ORDER BY id LIMIT 1",
      )
      .get() as { json: string };
    const event = JSON.parse(earlier.json);
    const digest = createHash('sha256').update(JSON.stringify(event.data.packet)).digest('hex');
    const { lastInsertRowid } = db
      .prepare('INSERT INTO events(json) VALUES (?)')
      .run(JSON.stringify({ ...event, data: { ...event.data, packet: { blob: digest } } }));
    db.close();
    const before = raw(paths.board, 'SELECT id, json FROM events ORDER BY id');
    expect(await prepare(paths.directory)).toEqual({
      kind: 'skipped',
      reason: `event ${lastInsertRowid} holds a value shaped like stored data`,
      retry: 'after-update',
    });
    expect(JSON.parse(readFileSync(paths.failure, 'utf8'))).toMatchObject({
      eventId: Number(lastInsertRowid),
    });
    expect(stamp(paths.board)).toBe(44);
    expect(raw(paths.board, 'SELECT id, json FROM events ORDER BY id')).toEqual(before);
    // The board stays inline, so the shape is read as the legacy data it is.
    const board = new Board(paths.board);
    try {
      expect(board.format).toBe(0);
      expect(board.events(1)[0]?.data).toMatchObject({ packet: { blob: digest } });
      expect(board.history(event.entityId)[0]?.data).toMatchObject({ packet: { blob: digest } });
      expect(resolveStoredValue(board, JSON.stringify({ blob: digest }), 'a packet')).toEqual({
        blob: digest,
      });
    } finally {
      board.close();
    }
  });

  it('copies and verifies the event and record at the smallest rowid', async () => {
    const paths = folder();
    writeLegacyBoard(paths.board);
    const db = new Database(paths.board);
    db.exec(`INSERT INTO events(id, json)
      SELECT -9223372036854775808, json FROM events WHERE id = (SELECT max(id) FROM events);
      INSERT INTO entities(rowid, kind, id, json)
      VALUES (-9223372036854775808, 'fixture', 'first-key', '{"id":"first-key"}');`);
    db.close();
    const before = readBoard(paths.board);
    expect(await prepare(paths.directory)).toEqual(expect.objectContaining({ kind: 'migrated' }));
    expect(readBoard(paths.board)).toEqual(before);
    expect(raw(paths.board, 'SELECT count(*) AS n FROM events WHERE id < 0')).toEqual([{ n: 1 }]);
    expect(raw(paths.board, 'SELECT count(*) AS n FROM entities WHERE rowid < 0')).toEqual([
      { n: 1 },
    ]);
  });

  it('counts an unfinished attempt and clears it once the migration finishes', async () => {
    const paths = legacy();
    writeFileSync(paths.attempt, JSON.stringify({ build: 'build-a', unfinished: 1 }));
    let seen: unknown;
    await expectMigrated(paths, {
      step: (name: MigrationStep) => {
        if (name === 'events') seen = JSON.parse(readFileSync(paths.attempt, 'utf8'));
      },
    });
    expect(seen).toEqual({ build: 'build-a', unfinished: 2 });
    expect(existsSync(paths.attempt)).toBe(false);
  });

  it('an unsupported schema object is deterministic', async () => {
    const paths = legacy();
    const db = new Database(paths.board);
    db.exec('CREATE VIEW fixture_view AS SELECT 1');
    db.close();
    expect(await prepare(paths.directory)).toEqual({
      kind: 'skipped',
      reason: 'the board holds an unsupported view fixture_view',
      retry: 'after-update',
    });
  });
});
