import {
  cardInput,
  type Card,
  type Conversation,
  type Role,
  type Run,
  type Skill,
} from '@pitchcrew/core';
import { copyFileSync, rmSync } from 'node:fs';
import { Board, deleteJob } from '../../src/index.ts';
import { reviewFixturePacket } from './application-context.ts';
import { laterEvents, inlineVersionedEvents, versionTwoEvents } from './historical-events.ts';
import { writeInlineBoard } from './inline-board.ts';
import { packet } from './packet.ts';

/** The orchestrator's turn-activity side table, as it creates it. */
export const checkpointTable = `CREATE TABLE IF NOT EXISTS run_activity_checkpoints (
    run_id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL
  )`;

export const fixtureSkills: Skill[] = [
  { id: 'skill-short', name: 'Short sentences', content: 'Keep sentences short.' },
  { id: 'skill-evidence', name: 'Evidence', content: 'Quote the profile for each claim.' },
] as Skill[];
const role = { id: 'writer', name: 'Writer', model: 'fixture-model' } as Role;

const reviewed = (board: Board) => {
  const card = board.createCard(cardInput.parse({ company: 'Legacy Fixture', title: 'Engineer' }));
  board.move(card.id, 'shortlisted', 'user');
  board.move(card.id, 'drafting', 'writer');
  board.updateCard(card.id, { packet }, 'writer', 'Drafted');
  board.move(card.id, 'in_review', 'writer');
  board.move(card.id, 'agreed', 'reviewer');
  reviewFixturePacket(board, card.id);
  return card.id;
};

export interface LegacyBoard {
  consumed: { id: string; cardId: string; digest: string };
  pending: { id: string; cardId: string; digest: string };
  runId: string;
  deletedCardId: string;
  tombstoneId: string;
  sequence: number;
}

/**
 * Writes a fictional board as a build before blobs left it: inline events from every version,
 * live cards, runs with skills, a consumed and a pending approval, a deleted card (an entity rowid
 * gap), a conversation tombstone, turn-activity rows, a `\/`-escaped event and an event sequence
 * above the last id. The file is copied while its writer is open, so most of it is in the WAL.
 */
export const writeLegacyBoard = (filename: string): LegacyBoard => {
  const staging = `${filename}.staging`;
  writeInlineBoard(staging, 44, (db) => {
    const insert = db.prepare('INSERT INTO events(json) VALUES (?)');
    for (const event of [...versionTwoEvents, ...laterEvents, ...inlineVersionedEvents])
      insert.run(JSON.stringify(event));
    const escaped = { ...inlineVersionedEvents[20]!, entityId: 'escaped-card' };
    escaped.data = { ...escaped.data, id: 'escaped-card', url: 'https://jobs.example.test/a/b' };
    insert.run(JSON.stringify(escaped).replaceAll('/', '\\/'));
    db.exec(checkpointTable);
    const checkpoint = db.prepare(
      'INSERT INTO run_activity_checkpoints(run_id, json) VALUES (?, ?)',
    );
    checkpoint.run('legacy-run', JSON.stringify({ entries: [], truncated: false }));
    checkpoint.run(
      'legacy-run-2',
      JSON.stringify({ entries: [{ kind: 'commentary' }], truncated: true }),
    );
  });
  const board = new Board(staging);
  try {
    if (board.format !== 0) throw new Error('The legacy fixture must stay inline.');
    board.db.pragma('wal_autocheckpoint = 0');
    const consumedCard = reviewed(board);
    const consumed = board.requestApproval(consumedCard);
    board.decideApproval(consumed.id, true);
    board.consumeApproval(consumed.id, consumedCard, consumed.digest);
    const pendingCard = reviewed(board);
    const pending = board.requestApproval(pendingCard);
    const run: Run = {
      id: 'legacy-run',
      cardId: pendingCard,
      roleId: 'writer',
      runtime: 'demo',
      status: 'running',
      message: '',
      startedAt: new Date(0).toISOString(),
      finishedAt: null,
      configuration: { role, revision: 'r1', skills: fixtureSkills, skillsRevision: 's1' },
    } as Run;
    board.record('run', run, 'writer', 'Started');
    board.record(
      'run',
      { ...run, status: 'completed', finishedAt: new Date(1).toISOString() },
      'writer',
      'Finished',
    );
    board.record(
      'run',
      { ...run, id: 'legacy-run-2', configuration: { ...run.configuration!, skills: [] } },
      'writer',
      'Started',
    );
    const doomed = board.createCard(
      cardInput.parse({ company: 'Removed Fixture', title: 'Engineer' }),
    );
    deleteJob(board, doomed.id, 'user', 'Removed');
    const conversation = {
      id: 'legacy-thread',
      title: 'Writer',
      kind: 'direct',
      participants: ['writer'],
      leadId: 'writer',
      cardId: null,
      createdBy: 'user',
      createdAt: '',
      updatedAt: '',
      archived: false,
      pinned: false,
      configurations: {},
    } as Conversation;
    board.record('conversation', conversation, 'user', 'Started');
    board.record(
      'conversation',
      { ...conversation, deletedAt: new Date(2).toISOString() },
      'user',
      'Deleted',
    );
    board.db.prepare("UPDATE sqlite_sequence SET seq = seq + 40 WHERE name = 'events'").run();
    const { sequence } = board.db
      .prepare("SELECT seq AS sequence FROM sqlite_sequence WHERE name = 'events'")
      .get() as { sequence: number };
    copyFileSync(staging, filename);
    copyFileSync(`${staging}-wal`, `${filename}-wal`);
    const card = (id: string) => board.get<Card>('card', id);
    if (card(pendingCard).state !== 'awaiting_approval')
      throw new Error('Fixture approval is not pending.');
    return {
      consumed: { id: consumed.id, cardId: consumedCard, digest: consumed.digest },
      pending: { id: pending.id, cardId: pendingCard, digest: pending.digest },
      runId: run.id,
      deletedCardId: doomed.id,
      tombstoneId: conversation.id,
      sequence,
    };
  } finally {
    board.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(staging + suffix, { force: true });
  }
};
