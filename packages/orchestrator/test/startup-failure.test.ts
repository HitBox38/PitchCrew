import { adapters } from '@pitchcrew/adapters';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createDaemon } from '../src/server.ts';
import { skillDirectory } from '../src/skills-directory.ts';
import { isolateRuntimes, restoreRuntimes } from './helpers/daemon.ts';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  restoreRuntimes();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

it('leaves public starter sources unrequested when runtime setup fails and releases the lock', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-test-startup-failure-'));
  directories.push(directory);
  isolateRuntimes();
  vi.spyOn(adapters.codex, 'detect').mockRejectedValue(new Error('Fixture runtime check failed.'));
  const preview = vi.spyOn(skillDirectory, 'preview').mockRejectedValue(new Error('Offline.'));
  await expect(createDaemon({ directory, port: 15012 })).rejects.toThrow(
    'Fixture runtime check failed.',
  );
  expect(preview).not.toHaveBeenCalled();
  // A clean retry must own the folder, seed normal paused roles and contain no partial skills.
  vi.mocked(adapters.codex.detect).mockResolvedValue({
    id: 'codex',
    available: false,
    version: '',
    detail: 'Fixture.',
  });
  const daemon = await createDaemon({ directory, port: 15012, seedSkills: false });
  try {
    expect(daemon.service.skills()).toEqual([]);
    expect(daemon.service.board.list('role')).toHaveLength(8);
  } finally {
    await daemon.close();
  }
});
