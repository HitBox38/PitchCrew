import type { ChatMessage } from '@pitchcrew/core';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readDataVersion } from '../src/crew/board-cursor.ts';
import { cachedWorkspaceMessages } from '../src/crew/workspace-sections.ts';
import { closeCrewContexts, crewContext } from './helpers/workspace-stream.ts';

vi.mock('../src/crew/board-cursor.ts', async (original) => {
  const actual = await original<typeof import('../src/crew/board-cursor.ts')>();
  return { ...actual, readDataVersion: vi.fn(actual.readDataVersion) };
});
afterEach(closeCrewContexts);

it('labels a cached section with the data_version of the read that served it', async () => {
  const context = await crewContext('pitchcrew-section-version-');
  const id = randomUUID();
  context.board.record(
    'message',
    {
      id,
      threadId: 'scout',
      from: 'scout',
      to: 'user',
      content: 'Fictional reply',
      cardId: null,
      runId: null,
      createdAt: new Date().toISOString(),
    } satisfies ChatMessage,
    'scout',
    'Fixture',
  );
  cachedWorkspaceMessages(context.board);
  const actual = await vi.importActual<typeof import('../src/crew/board-cursor.ts')>(
    '../src/crew/board-cursor.ts',
  );
  const other = new Database(join(context.directory, 'pitchcrew.db'));
  try {
    // Another connection edits the projection, without an event, just after the version is read.
    vi.mocked(readDataVersion).mockImplementationOnce((db) => {
      const version = actual.readDataVersion(db);
      other
        .prepare(
          "UPDATE entities SET json = json_set(json,'$.content','Fictional edit') WHERE kind='message' AND id=?",
        )
        .run(id);
      return version;
    });
    const first = cachedWorkspaceMessages(context.board);
    const second = cachedWorkspaceMessages(context.board);
    expect(JSON.stringify(second.messages)).toContain('Fictional edit');
    // Whatever the first read served, its label must differ from that of the changed previews.
    if (JSON.stringify(first.messages) !== JSON.stringify(second.messages))
      expect(first.messageHistory!.revision).not.toBe(second.messageHistory!.revision);
  } finally {
    other.close();
  }
});
