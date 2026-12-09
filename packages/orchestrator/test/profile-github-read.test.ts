import type { ConnectorManager } from '@pitchcrew/mcp/connectors';
import { expect, it } from 'vitest';
import { readGithubSource } from '../src/profile-sources/github.ts';

const sha = 'a'.repeat(40);
const input = { provider: 'github' as const, repository: 'fictional/notes', path: 'notes' };
const paths = Array.from({ length: 10 }, (_, index) => `notes/note-${index}.md`);

it('reads Profile files a few at a time and keeps their listing order', async () => {
  let active = 0;
  let peak = 0;
  const manager = {
    call: async (name: string, raw: unknown) => {
      const { path } = raw as { path: string };
      if (name === 'github_get_revision') return { sha };
      if (path === 'notes')
        return { entries: paths.map((child) => ({ path: child, type: 'file' })) };
      active++;
      peak = Math.max(peak, active);
      // Later files answer first, so the result order must come from the listing.
      await new Promise((resolve) => setTimeout(resolve, 40 - paths.indexOf(path) * 3));
      active--;
      return { text: `Fictional ${path}`, sha: 'b'.repeat(40) };
    },
  } as unknown as ConnectorManager;
  const source = await readGithubSource(manager, input, new AbortController().signal);
  expect(source.files.map((file) => file.path)).toEqual(paths);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(6);
});

it('stops reading the remaining files after one read fails', async () => {
  const read: string[] = [];
  const manager = {
    call: async (name: string, raw: unknown, signal: AbortSignal) => {
      const { path } = raw as { path: string };
      if (name === 'github_get_revision') return { sha };
      if (path === 'notes')
        return { entries: paths.map((child) => ({ path: child, type: 'file' })) };
      signal.throwIfAborted();
      read.push(path);
      if (path === paths[0]) throw new Error('Connector request failed (500).');
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { text: 'Fictional note', sha: 'b'.repeat(40) };
    },
  } as unknown as ConnectorManager;
  await expect(readGithubSource(manager, input, new AbortController().signal)).rejects.toThrow(
    'Connector request failed (500).',
  );
  expect(read.length).toBeLessThan(paths.length);
});
