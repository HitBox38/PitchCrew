/**
 * Board migration under the real Bun runtime: a child killed by PID at ten boundaries, two
 * processes on one data folder, and a ~50 MB migration with bounded memory. Independent of
 * Vitest's Node host.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { Run } from '@pitchcrew/core';
import {
  decodeStoredEvent,
  isBlobRef,
  prepareBoard,
  runSkills,
  type MigrationStep,
} from '@pitchcrew/board';
import { writeInlineBoard } from '../../../board/test/fixtures/inline-board.ts';
import { writeLegacyBoard } from '../../../board/test/fixtures/legacy-board.ts';
import { packet } from '../../../board/test/fixtures/packet.ts';

assert.ok(process.versions.bun, 'This contract must execute in Bun, not a Node test host.');
const bun = (
  globalThis as unknown as {
    Bun: { gc: (force: boolean) => void; sleep: (ms: number) => Promise<void> };
  }
).Bun;
const childScript = fileURLToPath(new URL('./board-migration-child.ts', import.meta.url));
const build = () => 'runtime-fixture-build';
const folders: string[] = [];
const children = new Set<number>();
const folder = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-bun-migration-'));
  folders.push(directory);
  return directory;
};

/** A digest of a board's decoded events and records (run skills resolved), in either format. */
const digest = (file: string) => {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const store = { db };
    const hash = createHash('sha256');
    const events = db.prepare('SELECT id, json FROM events WHERE id > ? ORDER BY id LIMIT 500');
    for (let after = 0; ;) {
      const rows = events.all(after) as { id: number; json: string }[];
      if (!rows.length) break;
      for (const row of rows) hash.update(JSON.stringify(decodeStoredEvent(store, row)));
      after = rows.at(-1)!.id;
    }
    const entities = db.prepare(
      'SELECT rowid, kind, id, json FROM entities WHERE rowid > ? ORDER BY rowid LIMIT 500',
    );
    for (let after = 0; ;) {
      const rows = entities.all(after) as { rowid: number; kind: string; json: string }[];
      if (!rows.length) break;
      for (const row of rows) {
        const data = JSON.parse(row.json) as Run;
        const resolved =
          row.kind === 'run' && isBlobRef(data.configuration?.skills)
            ? { ...data, configuration: { ...data.configuration, skills: runSkills(store, data) } }
            : data;
        hash.update(`${row.rowid}|${row.kind}|${JSON.stringify(resolved)}`);
      }
      after = rows.at(-1)!.rowid;
    }
    return hash.digest('hex');
  } finally {
    db.close();
  }
};

const start = (...args: string[]) => {
  const child = spawn(process.execPath, ['--no-env-file', '--no-install', childScript, ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.add(child.pid!);
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  const exited = new Promise<number | null>((done) =>
    child.once('exit', (code) => {
      children.delete(child.pid!);
      done(code);
    }),
  );
  const line = async (prefix: string, timeout = 60_000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = output.split(/\r?\n/).find((text) => text.startsWith(prefix));
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`No "${prefix}" from the child.`);
      await bun.sleep(25);
    }
  };
  /** Ends the child abruptly, addressed by its PID only. */
  const kill = async () => {
    process.kill(child.pid!, 'SIGKILL');
    await exited;
  };
  return { exited, line, kill, output: () => output };
};

const expectClean = (directory: string, label: string) => {
  const board = join(directory, 'pitchcrew.db');
  assert.ok(statSync(board).size > 0, `${label}: the board is never empty`);
  for (const suffix of ['-wal', '-shm', '-journal', '.migrating', '.migrating-journal'])
    assert.ok(!existsSync(board + suffix), `${label}: no ${suffix} remains`);
  assert.ok(!existsSync(join(directory, 'migration-attempt.json')), `${label}: attempt cleared`);
};

const killAtBoundaries = async () => {
  const boundaries: MigrationStep[] = [
    'checkpoint',
    'journal',
    'link',
    'prefetch',
    'events',
    'entities',
    'index',
    'verify',
    'stamp',
    'sealed',
  ];
  for (const step of boundaries) {
    const directory = folder();
    const board = join(directory, 'pitchcrew.db');
    writeLegacyBoard(board);
    const before = digest(board);
    const child = start('stop', directory, step);
    await child.line(`AT ${step}`);
    await child.kill();
    assert.ok(statSync(board).size > 0, `${step}: the killed migration left the board in place`);
    const result = await prepareBoard(directory, { build });
    assert.equal(result.kind, 'migrated', `${step}: the next start migrates`);
    assert.equal(digest(board), before, `${step}: decoded data is unchanged`);
    assert.equal(digest(join(directory, 'pitchcrew.pre-migration.db')), before);
    expectClean(directory, step);
  }
  // Two hard stops on one build stop the retries; a later build migrates.
  const directory = folder();
  writeLegacyBoard(join(directory, 'pitchcrew.db'));
  for (let attempt = 0; attempt < 2; attempt++) {
    const child = start('stop', directory, 'events');
    await child.line('AT events');
    await child.kill();
  }
  assert.deepEqual(await prepareBoard(directory, { build }), {
    kind: 'skipped',
    reason: 'it stopped twice without finishing',
    retry: 'after-update',
  });
  assert.equal((await prepareBoard(directory, { build: () => 'next-build' })).kind, 'migrated');
};

const twoProcesses = async () => {
  const directory = folder();
  const board = join(directory, 'pitchcrew.db');
  writeLegacyBoard(board);
  const before = digest(board);
  // The owner takes the lease directly, as if its JSON lock had been reclaimed after its health
  // grace expired, and pauses mid-migration.
  const owner = start('hold', directory);
  await owner.line('HOLDING');
  const files = readdirSync(directory).sort();
  const refused = start('refuse', directory);
  assert.match(await refused.line('REFUSED'), /BoardLeaseBusyError/);
  await refused.exited;
  assert.deepEqual(readdirSync(directory).sort(), files, 'a refused start opens no board file');
  const waiter = start('wait', directory);
  await bun.sleep(1000);
  assert.ok(!waiter.output().includes('LEASED'), 'the service waits for the owner');
  assert.deepEqual(readdirSync(directory).sort(), files, 'a waiting start opens no board file');
  await owner.kill();
  const result = JSON.parse((await waiter.line('RESULT ')).slice('RESULT '.length));
  assert.equal(result.kind, 'migrated', 'exactly one recovery pass migrates after the owner died');
  assert.equal(await waiter.exited, 0);
  assert.equal(digest(board), before);
  expectClean(directory, 'two processes');
};

/** A ~50 MB inline board: repeated packets and skills, plus one 4 MB row. */
const writeLargeBoard = (file: string) =>
  writeInlineBoard(file, 44, (db) => {
    const event = db.prepare('INSERT INTO events(json) VALUES (?)');
    const entity = db.prepare('INSERT OR REPLACE INTO entities(kind, id, json) VALUES (?, ?, ?)');
    const text = (seed: number, size: number) =>
      `Fictional line ${seed}. `.repeat(Math.ceil(size / 18)).slice(0, size);
    const record = (kind: string, data: { id: string; [key: string]: unknown }) => {
      event.run(
        JSON.stringify({
          id: 0,
          version: 44,
          kind,
          entityId: data.id,
          data,
          actor: 'writer',
          message: 'Fixture',
          createdAt: new Date(0).toISOString(),
        }),
      );
      entity.run(kind, data.id, JSON.stringify(data));
    };
    db.transaction(() => {
      for (let card = 0; card < 300; card++) {
        const saved = { ...packet, resume: text(card, 12_000), coverLetter: text(card, 3_000) };
        for (let save = 0; save < 6; save++)
          record('card', { id: `large-card-${card}`, state: 'drafting', packet: saved, save });
      }
      const skills = Array.from({ length: 8 }, (_, index) => ({
        id: `skill-${index}`,
        name: `Fictional skill ${index}`,
        content: text(index, 1200),
      }));
      for (let run = 0; run < 600; run++)
        for (const status of ['running', 'completed'])
          record('run', {
            id: `large-run-${run}`,
            status,
            configuration: {
              role: { id: 'writer', name: 'Writer', instructions: text(run % 5, 2000) },
              revision: 'r1',
              skills,
              skillsRevision: 's1',
            },
          } as { id: string });
      record('card', { id: 'largest-card', packet: { ...packet, resume: text(9, 4_000_000) } } as {
        id: string;
      });
    })();
  });

const boundedMemory = async () => {
  const directory = folder();
  const board = join(directory, 'pitchcrew.db');
  writeLargeBoard(board);
  const before = digest(board);
  const fromBytes = statSync(board).size;
  bun.gc(true);
  const baseline = process.memoryUsage().rss;
  let peak = baseline;
  let collections = 0;
  const gc = bun.gc;
  // Writable but not configurable in Bun 1.4.
  bun.gc = (force: boolean) => {
    collections++;
    return gc(force);
  };
  const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 10);
  const started = performance.now();
  let result;
  try {
    result = await prepareBoard(directory, { build });
  } finally {
    clearInterval(sample);
    bun.gc = gc;
  }
  const seconds = (performance.now() - started) / 1000;
  peak = Math.max(peak, process.memoryUsage().rss);
  assert.equal(result.kind, 'migrated');
  assert.ok(collections > 0, 'Bun.gc ran between batches');
  const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
  assert.ok(fromBytes > 40 * 1024 * 1024, `fixture is ${mb(fromBytes)} MB`);
  assert.ok(peak < 300 * 1024 * 1024, `peak RSS ${mb(peak)} MB stays under 300 MB`);
  assert.equal(digest(board), before);
  console.log(
    `Migrated ${mb(fromBytes)} MB → ${mb(statSync(board).size)} MB in ${seconds.toFixed(1)} s; peak RSS ${mb(peak)} MB (baseline ${mb(baseline)} MB); ${collections} collections.`,
  );
};

try {
  await killAtBoundaries();
  await twoProcesses();
  await boundedMemory();
  console.log('Board migration runtime checks passed.');
} finally {
  for (const pid of children) process.kill(pid, 'SIGKILL');
  for (const directory of folders)
    if (
      dirname(directory) === resolve(tmpdir()) &&
      basename(directory).startsWith('pitchcrew-bun-migration-')
    )
      rmSync(directory, { recursive: true, force: true });
}
