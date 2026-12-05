import { afterEach, expect, test } from 'vitest';
import {
  countFiles,
  pruneRuntimeDependencies,
  pruneRuntimeFiles,
  stageRuntimePackages,
  stageRuntimeSources,
} from '../../../scripts/installer-runtime.ts';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
const workspace = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-installer-'));
  directories.push(directory);
  return directory;
};
const packageAt = async (path: string, name: string, extra: Record<string, unknown> = {}) => {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...extra }));
};
const fileAt = async (path: string, text = 'fixture') => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};
const missing = (path: string) => expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' });

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    if (
      dirname(directory) !== resolve(tmpdir()) ||
      !basename(directory).startsWith('pitchcrew-installer-')
    )
      throw new Error('Unsafe fixture cleanup path.');
    await rm(directory, { recursive: true, force: true });
  }
});

test('stages manifests and dependency patches for the frozen install, and no package sources', async () => {
  const directory = await workspace();
  const root = join(directory, 'source');
  const runtime = join(directory, 'runtime');
  const patch = 'patches/@example%2Fui@1.0.0.patch';
  const patchText = 'diff --git a/index.js b/index.js\n';
  await packageAt(root, 'fixture', { patchedDependencies: { '@example/ui@1.0.0': patch } });
  await fileAt(join(root, patch), patchText);
  await fileAt(join(root, 'README.md'));
  await packageAt(join(root, 'packages/core'), '@pitchcrew/core');
  await fileAt(join(root, 'packages/core/src/index.ts'));
  await stageRuntimeSources(root, runtime, [
    'package.json',
    patch,
    'README.md',
    'packages/core/package.json',
    'packages/core/src/index.ts',
  ]);
  const metadata = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'));
  for (const path of Object.values(metadata.patchedDependencies) as string[])
    expect(await readFile(join(runtime, path), 'utf8')).toBe(patchText);
  expect(JSON.parse(await readFile(join(runtime, 'packages/core/package.json'), 'utf8')).name).toBe(
    '@pitchcrew/core',
  );
  await missing(join(runtime, 'README.md'));
  await missing(join(runtime, 'packages/core/src'));
});

test('replaces staged workspaces with the UI, the packet fonts and the one-line forwarder', async () => {
  const directory = await workspace();
  const root = join(directory, 'source');
  const runtime = join(directory, 'runtime');
  await fileAt(join(root, 'packages/ui/dist/index.html'));
  await fileAt(join(root, 'packages/packet/fonts/Fixture.ttf'));
  await packageAt(join(runtime, 'packages/core'), '@pitchcrew/core');
  await stageRuntimePackages(root, runtime);
  expect((await readdir(join(runtime, 'packages'))).sort()).toEqual([
    'orchestrator',
    'packet',
    'ui',
  ]);
  expect(await readFile(join(runtime, 'packages/orchestrator/src/cli.ts'), 'utf8')).toBe(
    "import '../../../dist/cli.js';\n",
  );
  expect(await countFiles(join(runtime, 'packages'))).toBe(3);
});

test('keeps externals with transitive, nested, optional and installed peer dependencies, and drops the rest', async () => {
  const directory = await workspace();
  const modules = join(directory, 'node_modules');
  await packageAt(join(modules, 'alpha'), 'alpha', {
    dependencies: { leaf: '1.0.0' },
    optionalDependencies: { native: '1.0.0', absent: '1.0.0' },
    peerDependencies: { peer: '1.0.0' },
  });
  await packageAt(join(modules, 'alpha/node_modules/leaf'), 'leaf');
  for (const name of ['native', 'peer', 'vite', 'tsx', '@example/unused-font'])
    await packageAt(join(modules, name), name);
  await packageAt(join(directory, 'packages/core'), '@pitchcrew/core');
  await mkdir(join(modules, '@pitchcrew'), { recursive: true });
  await symlink(
    join(directory, 'packages/core'),
    join(modules, '@pitchcrew/core'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await fileAt(join(modules, '.bin/vite'));
  await pruneRuntimeDependencies(directory, ['alpha']);
  for (const name of ['alpha', 'native', 'peer', 'alpha/node_modules/leaf'])
    expect((await lstat(join(modules, name))).isDirectory()).toBe(true);
  for (const name of ['vite', 'tsx', '@example', '@pitchcrew', '.bin'])
    await missing(join(modules, name));
  // Removing a workspace link never removes the workspace it pointed to.
  expect((await lstat(join(directory, 'packages/core/package.json'))).isFile()).toBe(true);
});

test('rejects a missing external or required dependency before removing files', async () => {
  const directory = await workspace();
  await packageAt(join(directory, 'node_modules/unused'), 'unused');
  await expect(pruneRuntimeDependencies(directory, ['absent'])).rejects.toThrow(
    'Missing runtime dependency absent.',
  );
  await packageAt(join(directory, 'node_modules/alpha'), 'alpha', {
    dependencies: { missing: '1.0.0' },
  });
  await expect(pruneRuntimeDependencies(directory, ['alpha'])).rejects.toThrow(
    'Missing runtime dependency missing in alpha',
  );
  expect((await lstat(join(directory, 'node_modules/unused'))).isDirectory()).toBe(true);
});

test('removes declarations, maps, docs, tests and unused native and PDF.js parts but keeps licences', async () => {
  const directory = await workspace();
  const modules = join(directory, 'node_modules');
  await packageAt(join(modules, 'alpha'), 'alpha');
  for (const file of [
    'index.js',
    'index.d.ts',
    'index.js.map',
    'README.md',
    'LICENSE.md',
    'LICENSE',
  ])
    await fileAt(join(modules, 'alpha', file));
  await fileAt(join(modules, 'alpha/test/fixture.js'));
  await fileAt(join(modules, 'alpha/docs/guide.html'));
  await fileAt(join(modules, 'alpha/lib/test/runtime.js'));
  await packageAt(join(modules, '@scope/beta'), '@scope/beta');
  await fileAt(join(modules, '@scope/beta/test/fixture.js'));
  await packageAt(join(modules, 'better-sqlite3'), 'better-sqlite3');
  for (const file of [
    'build/Release/better_sqlite3.node',
    'lib/index.js',
    'deps/sqlite3.c',
    'src/addon.cpp',
  ])
    await fileAt(join(modules, 'better-sqlite3', file));
  // Build-time headers, nested or hoisted, and node-pty's build inputs are never loaded.
  await packageAt(join(modules, 'node-addon-api'), 'node-addon-api');
  await packageAt(join(modules, 'better-sqlite3/node_modules/node-addon-api'), 'node-addon-api');
  await packageAt(join(modules, 'node-pty'), 'node-pty');
  for (const file of ['lib/index.js', 'prebuilds/win32-x64/pty.node', 'src/pty.cc', 'scripts/a.js'])
    await fileAt(join(modules, 'node-pty', file));
  await packageAt(join(modules, 'pdfjs-dist'), 'pdfjs-dist');
  for (const file of [
    'legacy/build/pdf.mjs',
    'standard_fonts/FoxitSans.pfb',
    'build/pdf.mjs',
    'web/viewer.mjs',
    'types/index.d.ts',
    'image_decoders/pdf.image_decoders.mjs',
    'legacy/web/viewer.mjs',
  ])
    await fileAt(join(modules, 'pdfjs-dist', file));
  await pruneRuntimeFiles(directory);
  for (const file of ['index.d.ts', 'index.js.map', 'README.md', 'test', 'docs'])
    await missing(join(modules, 'alpha', file));
  for (const file of ['index.js', 'LICENSE.md', 'LICENSE', 'lib/test/runtime.js'])
    expect((await lstat(join(modules, 'alpha', file))).isFile()).toBe(true);
  await missing(join(modules, '@scope/beta/test'));
  await missing(join(modules, 'better-sqlite3/deps'));
  await missing(join(modules, 'better-sqlite3/src'));
  expect(
    (await lstat(join(modules, 'better-sqlite3/build/Release/better_sqlite3.node'))).isFile(),
  ).toBe(true);
  await missing(join(modules, 'node-addon-api'));
  await missing(join(modules, 'better-sqlite3/node_modules/node-addon-api'));
  for (const folder of ['src', 'scripts']) await missing(join(modules, 'node-pty', folder));
  for (const file of ['lib/index.js', 'prebuilds/win32-x64/pty.node'])
    expect((await lstat(join(modules, 'node-pty', file))).isFile()).toBe(true);
  for (const folder of ['build', 'web', 'types', 'image_decoders', 'legacy/web'])
    await missing(join(modules, 'pdfjs-dist', folder));
  for (const file of ['legacy/build/pdf.mjs', 'standard_fonts/FoxitSans.pfb'])
    expect((await lstat(join(modules, 'pdfjs-dist', file))).isFile()).toBe(true);
});
