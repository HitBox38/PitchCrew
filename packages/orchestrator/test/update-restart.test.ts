import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  markUpdateRestart,
  verifyServingBuild,
  verifyUpdateRestart,
} from '../src/background/update-restart.ts';
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-update-restart-'));
  directories.push(directory);
  await markUpdateRestart(directory, '0.2.0');
  return directory;
};

const directories: string[] = [];
const build = { version: '0.2.0', commit: 'b'.repeat(40), packaged: true };
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

it('verifies both version and exact commit before clearing a successful restart marker', async () => {
  const directory = await fixture();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('', {
        headers: { 'set-cookie': 'pitchcrew_session=fixture; HttpOnly; SameSite=Strict' },
      }),
    )
    .mockResolvedValueOnce(Response.json({ current: build }));
  vi.stubGlobal('fetch', fetcher);
  await verifyUpdateRestart(directory, build, 'http://127.0.0.1:4417');
  expect(fetcher.mock.calls[1][1].headers).toEqual({
    cookie: 'pitchcrew_session=fixture',
    'x-pitchcrew-client': 'ui',
  });
  await expect(readFile(join(directory, 'update-restart.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

it.each([
  { ...build, version: '0.1.0' },
  { ...build, commit: 'a'.repeat(40) },
])('refuses a stale or unrelated daemon without deleting the marker (%j)', async (current) => {
  const directory = await fixture();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response('', {
          headers: { 'set-cookie': 'pitchcrew_session=fixture' },
        }),
      )
      .mockResolvedValueOnce(Response.json({ current })),
  );
  await expect(verifyUpdateRestart(directory, build, 'http://127.0.0.1:4417')).rejects.toThrow(
    'previous daemon',
  );
  expect(await readFile(join(directory, 'update-restart.json'), 'utf8')).toContain('0.2.0');
});

const serving = (current: typeof build) =>
  vi
    .fn()
    .mockResolvedValueOnce(
      new Response('', { headers: { 'set-cookie': 'pitchcrew_session=fixture' } }),
    )
    .mockResolvedValueOnce(Response.json({ current }));

it.each([
  ['reopening the previous app after a failed OS installation', '0.1.0'],
  ['rolling back from a trial version that never opened the board', '0.2.0'],
])(
  'verifies its own build is serving before clearing a marker for another version: %s',
  async (_case, version) => {
    const directory = await fixture();
    await markUpdateRestart(directory, '0.3.0');
    const previous = { ...build, version, commit: 'c'.repeat(40) };
    const fetcher = serving(previous);
    vi.stubGlobal('fetch', fetcher);
    await verifyUpdateRestart(directory, previous, 'http://127.0.0.1:4417');
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(readFile(join(directory, 'update-restart.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  },
);

it('refuses a trial daemon still serving after a rollback without deleting the marker', async () => {
  const directory = await fixture();
  vi.stubGlobal('fetch', serving(build));
  await expect(
    verifyUpdateRestart(
      directory,
      { ...build, version: '0.1.0', commit: 'c'.repeat(40) },
      'http://127.0.0.1:4417',
    ),
  ).rejects.toThrow('previous daemon');
  expect(await readFile(join(directory, 'update-restart.json'), 'utf8')).toContain('0.2.0');
});

it('rejects invalid marker versions before writing', async () => {
  const directory = await fixture();
  await expect(markUpdateRestart(directory, '../../installer')).rejects.toThrow('Invalid update');
  expect(await readFile(join(directory, 'update-restart.json'), 'utf8')).toContain('0.2.0');
});

it.each(['{"version":"0.2', 'null', ''])(
  'clears a damaged restart marker once its own build is serving (%j)',
  async (text) => {
    const directory = await fixture();
    await writeFile(join(directory, 'update-restart.json'), text);
    vi.stubGlobal('fetch', serving(build));
    await verifyUpdateRestart(directory, build, 'http://127.0.0.1:4417');
    await expect(readFile(join(directory, 'update-restart.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  },
);

it('checks the serving build whatever the marker says, for update recovery', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response('', { headers: { 'set-cookie': 'pitchcrew_session=fixture' } }),
      )
      .mockResolvedValueOnce(Response.json({ current: { ...build, commit: 'c'.repeat(40) } })),
  );
  await expect(verifyServingBuild(build, 'http://127.0.0.1:4417')).rejects.toThrow('still running');
});
