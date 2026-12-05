import { execFileSync } from 'node:child_process';
import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { bundleRuntime, runtimeExternals } from './bundle-runtime.ts';
import {
  pruneRuntimeDependencies,
  pruneRuntimeFiles,
  stageRuntimePackages,
  stageRuntimeSources,
} from './installer-runtime.ts';
import { shellCode, shellIdentity, stageVersionedLayout } from './versioned-layout.ts';

const root = resolve('.');
const staging = resolve('dist/installer');
if (dirname(staging) !== join(root, 'dist')) throw new Error('Invalid installer staging path.');
const bunVersion = (await readFile(join(root, '.bun-version'), 'utf8')).trim();
if (process.versions.bun !== bunVersion)
  throw new Error(`Build standalone installers with Bun ${bunVersion}.`);
const node = JSON.parse(
  execFileSync(
    process.env.PITCHCREW_NODE_EXECUTABLE || 'node',
    [
      '--print',
      'JSON.stringify({ path: process.execPath, version: process.versions.node, bun: process.versions.bun })',
    ],
    { encoding: 'utf8', windowsHide: true },
  ),
) as { path: string; version: string; bun?: string };
if (node.bun || !isAbsolute(node.path) || !/^24\./.test(node.version))
  throw new Error(
    'Standalone installers require a Node.js 24 helper on PATH or PITCHCREW_NODE_EXECUTABLE.',
  );
await rm(staging, { recursive: true, force: true });
const runtime = join(staging, 'runtime');
await mkdir(runtime, { recursive: true });
const files = execFileSync('git', ['ls-files', '-z', '--cached'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);
if (
  await access('bunfig.toml').then(
    () => true,
    () => false,
  )
)
  files.push('bunfig.toml');
await stageRuntimeSources(root, runtime, [...files, 'bun.lock']);
await bundleRuntime(root, join(runtime, 'dist'));
const app = join(staging, 'app');
await mkdir(join(app, 'node_modules'), { recursive: true });
await cp('packages/desktop/dist', join(app, 'dist'), { recursive: true });
await cp('packages/desktop/assets', join(app, 'assets'), { recursive: true });
const metadata = JSON.parse(await readFile('package.json', 'utf8'));
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid installer build identity.');
await writeFile(join(runtime, 'build-info.json'), JSON.stringify({ commit }));
await writeFile(
  join(app, 'package.json'),
  JSON.stringify({
    name: 'pitchcrew',
    version: metadata.version,
    type: 'module',
    main: 'dist/main.mjs',
    description: 'Local-first job search with a crew of AI agents',
    author: 'Tomer Norman',
  }),
);
await mkdir(join(runtime, 'node'), { recursive: true });
await cp(node.path, join(runtime, 'node', process.platform === 'win32' ? 'node.exe' : 'node'));
await mkdir(join(runtime, 'bun'), { recursive: true });
await cp(process.execPath, join(runtime, 'bun', process.platform === 'win32' ? 'bun.exe' : 'bun'));
// Install with the pinned runtime directly, without shell shims or global package managers.
execFileSync(
  process.execPath,
  ['--no-env-file', 'install', '--production', '--frozen-lockfile', '--linker', 'hoisted'],
  { cwd: runtime, stdio: 'inherit' },
);
await pruneRuntimeDependencies(runtime, runtimeExternals);
await pruneRuntimeFiles(runtime);
await stageRuntimePackages(root, runtime);
execFileSync(
  node.path,
  [join(runtime, 'node_modules/playwright/cli.js'), 'install', 'chromium', '--no-shell'],
  {
    cwd: runtime,
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'browsers') },
  },
);
if (process.platform === 'win32') {
  // electron-builder names the uninstall entry after this UUID of the app id.
  const builder = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  const { UUID } = builder('builder-util-runtime') as {
    UUID: { v5(name: string, namespace: Buffer): string; parse(uuid: string): Buffer };
  };
  await stageVersionedLayout({
    staging,
    desktop: 'packages/desktop',
    version: metadata.version,
    shell: shellIdentity(
      metadata.devDependencies.electron,
      bunVersion,
      await shellCode({
        desktop: 'packages/desktop',
        bunfig: join(runtime, 'bunfig.toml'),
        builderConfig: 'electron-builder.config.ts',
        electronBuilder: metadata.devDependencies['electron-builder'],
      }),
    ),
    // electron-builder's NSIS APP_GUID: a v5 UUID of the appId in its parsed namespace.
    uninstallKey: UUID.v5('dev.pitchcrew.app', UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')),
  });
  await writeFile(
    join(app, 'package.json'),
    JSON.stringify({
      ...JSON.parse(await readFile(join(app, 'package.json'), 'utf8')),
      main: 'dist/bootstrap.mjs',
    }),
  );
}
