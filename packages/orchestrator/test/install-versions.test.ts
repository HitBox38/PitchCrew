import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bootstrapContract,
  installedVersions,
  mayOpenBoard,
  planBoot,
  readState,
  updateState,
  withStateLock,
  type BootFacts,
  type ShellId,
} from '../src/install-versions.ts';

const shell: ShellId = {
  platform: 'win32',
  arch: 'x64',
  electron: '44.11.1',
  bun: '1.4.4',
  bootstrapContract,
};
const facts = (overrides: Partial<BootFacts>): BootFacts => ({
  state: { current: '1.0.0' },
  baked: '1.0.0',
  installed: ['1.1.0', '1.0.0'],
  boardOpened: () => false,
  now: () => '2026-12-04T00:00:00.000Z',
  ...overrides,
});
const trial = { version: '1.1.0', commit: 'b'.repeat(40) };

describe('planBoot', () => {
  it('boots the current version without writing', () => {
    expect(planBoot(facts({}))).toEqual({ version: '1.0.0', outcome: 'current' });
  });
  it('counts the first start of a trial as an attempt', () => {
    expect(
      planBoot(facts({ state: { current: '1.0.0', trial: { ...trial, attempt: 0 } } })),
    ).toEqual({
      version: '1.1.0',
      write: { current: '1.0.0', trial: { ...trial, attempt: 1 } },
      outcome: 'trial',
    });
  });
  it('commits forward a trial that opened the board', () => {
    expect(
      planBoot(
        facts({
          state: { current: '1.0.0', trial: { ...trial, attempt: 1 } },
          boardOpened: (version) => version === '1.1.0',
        }),
      ),
    ).toEqual({ version: '1.1.0', write: { current: '1.1.0' }, outcome: 'committed' });
  });
  it('rolls back a trial that started before without opening the board', () => {
    expect(
      planBoot(facts({ state: { current: '1.0.0', trial: { ...trial, attempt: 1 } } })),
    ).toEqual({
      version: '1.0.0',
      write: { current: '1.0.0', failed: { version: '1.1.0', at: '2026-12-04T00:00:00.000Z' } },
      outcome: 'rolled-back',
    });
  });
  it('never rolls back across a board open, even when the trial payload is unusable', () => {
    expect(
      planBoot(
        facts({
          state: { current: '1.0.0', trial: { ...trial, attempt: 1 } },
          installed: ['1.0.0'],
          boardOpened: () => true,
        }),
      ),
    ).toEqual({ version: '1.1.0', outcome: 'committed' });
  });
  it('rolls back a trial whose payload is missing or built for another shell', () => {
    expect(
      planBoot(
        facts({
          state: { current: '1.0.0', trial: { ...trial, attempt: 0 } },
          installed: ['1.0.0'],
        }),
      ).outcome,
    ).toBe('rolled-back');
  });
  it('boots the baked version for an absent or damaged state, and writes nothing', () => {
    expect(planBoot(facts({ state: null }))).toEqual({ version: '1.0.0', outcome: 'fallback' });
  });
  it('boots the newest installed version when the baked one is gone', () => {
    expect(planBoot(facts({ state: null, baked: '0.9.0' }))).toEqual({
      version: '1.1.0',
      outcome: 'fallback',
    });
    expect(planBoot(facts({ state: { current: '0.8.0' }, baked: '0.9.0' }))).toEqual({
      version: '1.1.0',
      write: { current: '1.1.0' },
      outcome: 'fallback',
    });
  });
});

describe('mayOpenBoard', () => {
  it('lets only the trial or current version open the board, and any version without a state', () => {
    expect(mayOpenBoard(null, '1.1.0')).toBe(true);
    expect(mayOpenBoard({ current: '1.0.0', trial: { ...trial, attempt: 1 } }, '1.1.0')).toBe(true);
    expect(mayOpenBoard({ current: '1.0.0', trial: { ...trial, attempt: 1 } }, '1.0.0')).toBe(true);
    expect(mayOpenBoard({ current: '1.0.0', failed: { version: '1.1.0', at: 'x' } }, '1.1.0')).toBe(
      false,
    );
    expect(mayOpenBoard({ current: '1.0.0' }, '1.1.0')).toBe(false);
    expect(mayOpenBoard({ failed: { version: '1.1.0', at: 'x' } }, '1.1.0')).toBe(false);
    expect(mayOpenBoard({ failed: { version: '1.1.0', at: 'x' } }, '1.0.0')).toBe(true);
  });
});

describe('state files', () => {
  let resources: string;
  const versions = () => join(resources, 'versions');
  const install = async (version: string, payloadShell: ShellId = shell) => {
    const root = join(versions(), version, 'runtime');
    await mkdir(join(root, 'desktop', 'dist'), { recursive: true });
    await mkdir(join(root, 'dist'), { recursive: true });
    await writeFile(join(root, 'desktop', 'dist', 'main.mjs'), '');
    await writeFile(join(root, 'dist', 'cli.js'), '');
    await writeFile(join(root, 'shell.json'), JSON.stringify({ shell: payloadShell }));
  };
  beforeEach(async () => {
    resources = await mkdtemp(join(tmpdir(), 'pitchcrew-versions-'));
    await mkdir(versions());
  });
  afterEach(() => rm(resources, { recursive: true, force: true }));

  it('reads absent, damaged and invalid state as null', async () => {
    expect(readState(resources)).toBeNull();
    await writeFile(join(versions(), 'state.json'), '{"current":');
    expect(readState(resources)).toBeNull();
    await writeFile(join(versions(), 'state.json'), JSON.stringify({ current: '../../evil' }));
    expect(readState(resources)).toBeNull();
    await writeFile(join(versions(), 'state.json'), JSON.stringify({ current: '1.0.0' }));
    expect(readState(resources)).toEqual({ current: '1.0.0' });
  });

  it('lists only complete payloads built for this shell, newest first', async () => {
    await install('1.0.0');
    await install('1.10.0');
    await install('1.9.0');
    await install('2.0.0', { ...shell, electron: '45.0.0' });
    await mkdir(join(versions(), '3.0.0', 'runtime'), { recursive: true });
    await mkdir(join(versions(), '.stage-4.0.0'));
    expect(installedVersions(resources, shell)).toEqual(['1.10.0', '1.9.0', '1.0.0']);
  });

  it('writes atomically under the lock', async () => {
    updateState(resources, () => ({ current: '1.0.0' }));
    expect(JSON.parse(await readFile(join(versions(), 'state.json'), 'utf8'))).toEqual({
      current: '1.0.0',
    });
    expect(updateState(resources, () => null)).toBeNull();
    expect(readState(resources)).toEqual({ current: '1.0.0' });
  });

  it('waits for a held lock and replaces a stale one', async () => {
    const lock = join(versions(), 'state.lock');
    await writeFile(lock, '');
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    expect(withStateLock(resources, () => 'ran')).toBe('ran');
    await expect(readFile(lock)).rejects.toThrow();
  });
});
