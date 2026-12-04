/**
 * Builds the spike's releases on the disposable runner: installers A (1.90.0) and D (1.93.0), and
 * side-by-side releases derived from A's installed payload with their own version, commit and, for
 * the failure cases, a fault around the daemon's board-open step. Restores the checkout's files.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { bundleRuntime } from '../bundle-runtime.ts';
import { writeRuntimeArchive } from '../versioned-layout.ts';
import { fakeCommit, log, spikeRoot } from './lib.ts';

const root = resolve('.');
const builds = join(spikeRoot, 'builds');
const releases = join(spikeRoot, 'releases');
const work = join(spikeRoot, 'work');
const serverSource = join(root, 'packages/orchestrator/src/server.ts');
// The daemon's board-open step; faults go around it.
const boardStep = '  markBoardOpened();\n';
const pause = '  await new Promise((resolve) => setTimeout(resolve, 20_000));\n';

/** Daemon faults around the board-open step, compiled into a derived version's bundle. */
const faults = {
  none: boardStep,
  'exit-before-board': `  process.exit(3);\n${boardStep}`,
  'exit-after-marker': `${boardStep}  process.exit(4);\n`,
  'slow-before-marker': `${pause}${boardStep}`,
  'slow-after-marker': `${boardStep}${pause}`,
} as const;

const setVersion = async (version: string) => {
  const file = join(root, 'package.json');
  const metadata = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, `${JSON.stringify({ ...metadata, version }, null, 2)}\n`);
};

const sha512 = (bytes: Buffer) => createHash('sha512').update(bytes).digest('base64');

const updateYaml = (version: string, file: string, bytes: Buffer) => `version: ${version}
files:
  - url: ${file}
    sha512: ${sha512(bytes)}
    size: ${bytes.length}
path: ${file}
sha512: ${sha512(bytes)}
releaseDate: '${new Date().toISOString()}'
`;

/** A full installer build with its own version and build commit. */
const buildInstaller = async (name: string, version: string, commit: string) => {
  log('build installer', { name, version });
  await setVersion(version);
  execFileSync(
    process.execPath,
    ['--no-env-file', '--no-install', 'scripts/prepare-desktop-release.ts'],
    { stdio: 'inherit' },
  );
  await writeFile(join(root, 'dist/installer/runtime/build-info.json'), JSON.stringify({ commit }));
  execFileSync('node', ['--import', 'tsx', 'scripts/build-desktop-installer.ts'], {
    stdio: 'inherit',
  });
  await rm(join(builds, name), { recursive: true, force: true });
  // The checkout and the spike folder can be on different drives, so copy rather than rename.
  await cp(join(root, 'dist/releases'), join(builds, name), { recursive: true });
  await rm(join(root, 'dist/releases'), { recursive: true, force: true });
};

const publishInstaller = async (name: string, version: string, commit: string) => {
  const folder = join(releases, name);
  await mkdir(folder, { recursive: true });
  for (const file of await readdir(join(builds, name)))
    if (/\.(exe|yml|blockmap|json|tar\.gz)$/.test(file))
      await cp(join(builds, name, file), join(folder, file));
  await writeFile(join(folder, 'release.json'), JSON.stringify({ commit, version }));
};

/** A side-by-side release: A's payload with a rebuilt bundle, version and commit. */
const derive = async (name: string, version: string, fault: keyof typeof faults) => {
  log('derive release', { name, version, fault });
  const commit = fakeCommit(version);
  const original = await readFile(serverSource, 'utf8');
  if (!original.includes(boardStep))
    throw new Error('The board-open step moved; update the spike.');
  await setVersion(version);
  const dist = join(work, name, 'dist');
  try {
    await writeFile(serverSource, original.replace(boardStep, faults[fault]));
    await bundleRuntime(root, dist);
  } finally {
    await writeFile(serverSource, original);
  }
  const a = join(builds, 'A', 'win-unpacked', 'resources');
  const resources = join(work, name, 'resources');
  const runtime = join(resources, 'versions', version, 'runtime');
  await rm(resources, { recursive: true, force: true });
  await cp(join(a, 'versions', '1.90.0', 'runtime'), runtime, { recursive: true });
  await rm(join(runtime, 'dist'), { recursive: true });
  await rename(dist, join(runtime, 'dist'));
  const metadata = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'));
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ ...metadata, version }));
  await writeFile(join(runtime, 'build-info.json'), JSON.stringify({ commit }));
  for (const browser of await readdir(join(a, 'browsers')))
    await mkdir(join(resources, 'browsers', browser), { recursive: true });
  const folder = join(releases, name);
  await mkdir(folder, { recursive: true });
  await writeRuntimeArchive({ resources, output: folder, version });
  // The installer is never run for a side-by-side release; electron-updater only needs its entry.
  const installer = `Pitchcrew-${version}-win-x64.exe`;
  const bytes = await readFile(join(builds, 'A', 'Pitchcrew-1.90.0-win-x64.exe'));
  await writeFile(join(folder, installer), bytes);
  await writeFile(join(folder, 'latest-x64.yml'), updateYaml(version, installer, bytes));
  await writeFile(join(folder, 'release.json'), JSON.stringify({ commit, version }));
};

const metadataBefore = await readFile(join(root, 'package.json'), 'utf8');
try {
  await rm(releases, { recursive: true, force: true });
  await mkdir(builds, { recursive: true });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  await buildInstaller('A', '1.90.0', head);
  await buildInstaller('D', '1.93.0', fakeCommit('1.93.0'));
  await publishInstaller('D', '1.93.0', fakeCommit('1.93.0'));
  await derive('B', '1.91.0', 'none');
  await derive('C1', '1.92.0', 'exit-before-board');
  await derive('C2', '1.92.1', 'exit-after-marker');
  await derive('C3', '1.92.2', 'slow-before-marker');
  await derive('C4', '1.92.3', 'slow-after-marker');
  await derive('F', '1.92.5', 'none');
  await writeFile(join(releases, 'server.json'), JSON.stringify({ latest: null }));
  const sizes: Record<string, number> = {};
  for (const name of ['A', 'D'])
    for (const file of await readdir(join(builds, name)))
      if (file.endsWith('.exe') || file.endsWith('.tar.gz'))
        sizes[`${name}/${file}`] = (await readFile(join(builds, name, file))).length;
  log('builds ready', { sizes });
} finally {
  await writeFile(join(root, 'package.json'), metadataBefore);
}
