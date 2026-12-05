import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, test } from 'vitest';
import {
  acceptsManifest,
  fetchManifest,
  demoteStage,
  parseManifest,
  promoteStage,
  stageRuntime,
  type RuntimeManifest,
} from '../src/updates/stage.ts';
import { bootstrapContract, type ShellId } from '@pitchcrew/orchestrator/install-versions';

const shell: ShellId = {
  platform: 'win32',
  arch: 'x64',
  electron: '44.11.1',
  bun: '1.4.4',
  bootstrapContract,
  code: 'a'.repeat(64),
};
const commit = 'c'.repeat(40);
const manifest: RuntimeManifest = {
  version: '1.1.0',
  commit,
  shell,
  browsers: 'chromium-1200',
  file: 'Pitchcrew-1.1.0-win-x64-runtime.tar.gz',
  sha512: `${'A'.repeat(86)}==`,
  size: 10,
  entries: 5,
};

let resources: string;
beforeEach(async () => {
  resources = await mkdtemp(join(tmpdir(), 'pitchcrew-stage-'));
  await mkdir(join(resources, 'versions'), { recursive: true });
  await mkdir(join(resources, 'browsers', 'chromium-1200'), { recursive: true });
});
afterEach(() => rm(resources, { recursive: true, force: true }));

describe('runtime manifests', () => {
  it('accepts only a complete manifest with safe names', () => {
    expect(parseManifest(manifest)).toEqual(manifest);
    for (const broken of [
      { file: '..\\setup.exe' },
      { file: 'Pitchcrew.exe' },
      { browsers: '../chromium' },
      { commit: 'main' },
      { version: '../1.0.0' },
      { sha512: 'abc' },
      { size: -1 },
      { shell: null },
      { shell: { ...shell, code: 'abc' } },
    ])
      expect(parseManifest({ ...manifest, ...broken })).toBeNull();
  });

  it('switches side by side only for the pinned release on the same shell with its Chromium', () => {
    const expected = { version: '1.1.0', commit, shell, resources };
    expect(acceptsManifest(null, expected)).toBe(false);
    expect(acceptsManifest({ ...manifest, commit: 'd'.repeat(40) }, expected)).toBe(false);
    expect(acceptsManifest({ ...manifest, version: '1.2.0' }, expected)).toBe(false);
    expect(
      acceptsManifest({ ...manifest, shell: { ...shell, electron: '45.0.0' } }, expected),
    ).toBe(false);
    // The same Electron and Bun with another bootstrap or installer is another shell.
    expect(
      acceptsManifest({ ...manifest, shell: { ...shell, code: 'b'.repeat(64) } }, expected),
    ).toBe(false);
    expect(acceptsManifest({ ...manifest, browsers: 'chromium-1300' }, expected)).toBe(false);
    expect(acceptsManifest(manifest, expected)).toBe(true);
  });

  it('stops reading a manifest past its size limit', async () => {
    let sent = 0;
    const endless = (async () =>
      new Response(
        new ReadableStream({
          pull: (controller) => {
            sent += 16_000;
            controller.enqueue(new Uint8Array(16_000).fill(32));
          },
        }),
      )) as unknown as typeof fetch;
    expect(await fetchManifest('http://127.0.0.1:9/m', endless, AbortSignal.timeout(5000))).toBe(
      null,
    );
    expect(sent).toBeLessThan(200_000);
    const small = (async () => new Response(JSON.stringify(manifest))) as unknown as typeof fetch;
    expect(await fetchManifest('http://127.0.0.1:9/m', small, AbortSignal.timeout(5000))).toEqual(
      manifest,
    );
  });
});

const windowsTest = test.skipIf(process.platform !== 'win32');

/** A fixture payload archive built with the same Windows tar the updater extracts with. */
const archive = async (overrides: { commit?: string } = {}) => {
  const source = join(resources, 'source');
  const runtime = join(source, 'runtime');
  await mkdir(join(runtime, 'desktop', 'dist'), { recursive: true });
  await mkdir(join(runtime, 'dist'), { recursive: true });
  await writeFile(join(runtime, 'desktop', 'dist', 'main.mjs'), '');
  await writeFile(join(runtime, 'dist', 'cli.js'), '');
  await writeFile(
    join(runtime, 'build-info.json'),
    JSON.stringify({ commit: overrides.commit ?? commit }),
  );
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ version: '1.1.0' }));
  await writeFile(join(runtime, 'shell.json'), JSON.stringify({ shell }));
  const file = join(resources, 'payload.tar.gz');
  execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), [
    '-czf',
    file,
    '-C',
    source,
    'runtime',
  ]);
  await rm(source, { recursive: true });
  const bytes = await readFile(file);
  return {
    bytes,
    manifest: {
      ...manifest,
      size: bytes.length,
      sha512: createHash('sha512').update(bytes).digest('base64'),
      entries: 9,
    },
  };
};

const serve = (bytes: Buffer) => {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    return new Response(new Uint8Array(bytes));
  }) as unknown as typeof fetch;
  return { calls, fetcher };
};

windowsTest('downloads, checks and unpacks a version beside the running one', async () => {
  const fixture = await archive();
  const { fetcher } = serve(fixture.bytes);
  const steps = new Set<string>();
  await stageRuntime({
    resources,
    manifest: fixture.manifest,
    url: 'http://127.0.0.1:9/archive',
    fetcher,
    progress: (step, fraction) => {
      expect(fraction).toBeGreaterThanOrEqual(0);
      expect(fraction).toBeLessThanOrEqual(1);
      steps.add(step);
    },
  });
  expect([...steps]).toEqual(['downloading', 'verifying', 'staging']);
  // Until the restart is confirmed, the stage is not a version any start picks.
  const stage = `.stage-1.1.0-${process.pid}`;
  expect(await readdir(join(resources, 'versions'))).toEqual([stage]);
  expect(
    existsSync(join(resources, 'versions', stage, 'runtime', 'desktop', 'dist', 'main.mjs')),
  ).toBe(true);
  promoteStage(resources, '1.1.0');
  expect(await readdir(join(resources, 'versions'))).toEqual(['1.1.0']);
  expect(
    existsSync(join(resources, 'versions', '1.1.0', 'runtime', 'desktop', 'dist', 'main.mjs')),
  ).toBe(true);
  // The state could not name it: back to the same stage, so a retry promotes it again.
  demoteStage(resources, '1.1.0');
  expect(await readdir(join(resources, 'versions'))).toEqual([stage]);
  promoteStage(resources, '1.1.0');
  expect(await readdir(join(resources, 'versions'))).toEqual(['1.1.0']);
});

windowsTest('replaces a leftover folder of the same version when it promotes', async () => {
  const fixture = await archive();
  await mkdir(join(resources, 'versions', '1.1.0', 'runtime', 'stale'), { recursive: true });
  await stageRuntime({
    resources,
    manifest: fixture.manifest,
    url: 'http://127.0.0.1:9/archive',
    fetcher: serve(fixture.bytes).fetcher,
    progress: () => {},
  });
  promoteStage(resources, '1.1.0');
  const names = await readdir(join(resources, 'versions'));
  expect(names).toContain('1.1.0');
  expect(names.some((name) => name.startsWith('.delete-1.1.0-'))).toBe(true);
  expect(existsSync(join(resources, 'versions', '1.1.0', 'runtime', 'stale'))).toBe(false);
});

windowsTest('fails a download that stops sending and keeps none of it', async () => {
  const fixture = await archive();
  const stalled = (async (_url: string, init?: RequestInit) =>
    new Response(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(new Uint8Array(fixture.bytes.subarray(0, 10)));
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      }),
    )) as unknown as typeof fetch;
  await expect(
    stageRuntime({
      resources,
      manifest: fixture.manifest,
      url: 'http://127.0.0.1:9/archive',
      fetcher: stalled,
      progress: () => {},
      stallMs: 200,
    }),
  ).rejects.toThrow('stalled');
  expect(await readdir(join(resources, 'versions'))).toEqual([]);
});

windowsTest('discards a download whose checksum differs and stages nothing', async () => {
  const fixture = await archive();
  const tampered = Buffer.from(fixture.bytes);
  tampered[tampered.length - 1] ^= 1;
  await expect(
    stageRuntime({
      resources,
      manifest: fixture.manifest,
      url: 'http://127.0.0.1:9/archive',
      fetcher: serve(tampered).fetcher,
      progress: () => {},
    }),
  ).rejects.toThrow('checksum');
  expect(await readdir(join(resources, 'versions'))).toEqual([]);
});

windowsTest('keeps a verified download when its contents fail the checks', async () => {
  const fixture = await archive({ commit: 'd'.repeat(40) });
  const first = serve(fixture.bytes);
  const stage = () =>
    stageRuntime({
      resources,
      manifest: fixture.manifest,
      url: 'http://127.0.0.1:9/archive',
      fetcher: first.fetcher,
      progress: () => {},
    });
  await expect(stage()).rejects.toThrow('does not match its release');
  expect(await readdir(join(resources, 'versions'))).toEqual([
    `.stage-1.1.0-${process.pid}.tar.gz`,
  ]);
  await expect(stage()).rejects.toThrow('does not match its release');
  expect(first.calls).toHaveLength(1);
});
