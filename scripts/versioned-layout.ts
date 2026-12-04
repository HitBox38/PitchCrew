import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { bootstrapContract, type ShellId } from '../packages/orchestrator/src/install-versions.ts';

/**
 * The stable forwarder the login task and pasted MCP configs start. It runs the trial in
 * `versions\state.json`, else its current version, else the version this installer shipped, else
 * the newest installed one. A missing or damaged state counts as absent; it never writes anything.
 */
export const forwarderSource = (
  baked: string,
) => `// Written by the installer build: starts the version this installation runs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const versions = new URL('../../../../versions/', import.meta.url);
const pattern = /^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$/;
const entry = (version) => new URL(\`\${version}/runtime/dist/cli.js\`, versions);
let named = [];
try {
  const state = JSON.parse(readFileSync(new URL('state.json', versions), 'utf8'));
  // A trial whose payload is missing falls back to the current version, never past it.
  named = [state?.trial?.version, state?.current];
} catch {}
let installed = [];
try {
  installed = readdirSync(versions).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
} catch {}
const version = [...named, ${JSON.stringify(baked)}, ...installed].find(
  (name) => typeof name === 'string' && pattern.test(name) && existsSync(entry(name)),
);
if (!version) throw new Error('No installed Pitchcrew version was found. Reinstall Pitchcrew.');
await import(entry(version).href);
`;

export const shellIdentity = (electron: string, bun: string, code: string): ShellId => ({
  platform: process.platform,
  arch: process.arch,
  electron,
  bun,
  bootstrapContract,
  code,
});

/**
 * The shell identity's `code`: a hash of what the installer freezes and a side-by-side update never
 * replaces. That is the bootstrap bundle (with the version rules it inlines), the forwarder, Bun's
 * config, and the installer scripts, electron-builder configuration and version behind the exe and
 * the uninstaller the next installer runs. Line endings are normalized, so a checkout's settings
 * cannot split one shell.
 */
export const shellCode = async (options: {
  desktop: string;
  bunfig: string;
  builderConfig: string;
  electronBuilder: string;
}) => {
  const installer = join(options.desktop, 'installer');
  const files = [
    join(options.desktop, 'dist', 'bootstrap.mjs'),
    options.bunfig,
    options.builderConfig,
    ...(await readdir(installer)).sort().map((name) => join(installer, name)),
  ];
  const hash = createHash('sha256')
    .update(`electron-builder ${options.electronBuilder}\n`)
    .update(forwarderSource('0.0.0'));
  for (const file of files)
    hash
      .update(`\n${basename(file)}\n`)
      .update((await readFile(file, 'utf8')).replace(/\r\n/g, '\n'));
  return hash.digest('hex');
};

/**
 * Windows installs a stable shell beside versioned payloads:
 * `shell/` (Bun, Bun config, forwarder) installs as `resources\runtime`, `browsers/` as the shared
 * `resources\browsers`, and `runtime/` (plus the desktop main process) as
 * `resources\versions\<v>\runtime`. The app archive holds only the bootstrap and its shell.json.
 */
export const stageVersionedLayout = async (options: {
  staging: string;
  desktop: string;
  version: string;
  shell: ShellId;
  uninstallKey: string;
}) => {
  const { staging, desktop, version, shell } = options;
  const runtime = join(staging, 'runtime');
  const stable = join(staging, 'shell');
  const app = join(staging, 'app');
  await rm(stable, { recursive: true, force: true });
  await mkdir(join(stable, 'packages/orchestrator/src'), { recursive: true });
  await rename(join(runtime, 'bun'), join(stable, 'bun'));
  await cp(join(runtime, 'bunfig.toml'), join(stable, 'bunfig.toml'));
  await writeFile(join(stable, 'packages/orchestrator/src/cli.ts'), forwarderSource(version));
  await rm(join(runtime, 'packages/orchestrator'), { recursive: true, force: true });
  await rm(join(staging, 'browsers'), { recursive: true, force: true });
  await rename(join(runtime, 'browsers'), join(staging, 'browsers'));
  await cp(join(desktop, 'dist'), join(runtime, 'desktop/dist'), { recursive: true });
  await rm(join(runtime, 'desktop/dist/bootstrap.mjs'));
  await cp(join(desktop, 'assets'), join(runtime, 'desktop/assets'), { recursive: true });
  await writeFile(join(runtime, 'shell.json'), JSON.stringify({ shell }));
  await rm(join(app, 'dist'), { recursive: true, force: true });
  await rm(join(app, 'assets'), { recursive: true, force: true });
  await mkdir(join(app, 'dist'), { recursive: true });
  await cp(join(desktop, 'dist/bootstrap.mjs'), join(app, 'dist/bootstrap.mjs'));
  await writeFile(
    join(app, 'shell.json'),
    JSON.stringify({ shell, baked: version, uninstallKey: options.uninstallKey }),
  );
};

/**
 * The side-by-side update: the installed payload as one archive, with a manifest that pins its
 * version, commit, shell, Chromium folder and SHA-512 (base64, like the installer's).
 */
export const writeRuntimeArchive = async (options: {
  resources: string;
  output: string;
  version: string;
}) => {
  const { resources, output, version } = options;
  const payload = join(resources, 'versions', version);
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const name = `Pitchcrew-${version}-win-${process.arch}-runtime`;
  const file = join(output, `${name}.tar.gz`);
  execFileSync(tar, ['-czf', file, '-C', payload, 'runtime'], { stdio: 'inherit' });
  const listing = execFileSync(tar, ['-tzf', file], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const bytes = await readFile(file);
  const runtime = join(payload, 'runtime');
  const { shell } = JSON.parse(await readFile(join(runtime, 'shell.json'), 'utf8'));
  const { commit } = JSON.parse(await readFile(join(runtime, 'build-info.json'), 'utf8'));
  const browsers = (await readdir(join(resources, 'browsers'))).find((entry) =>
    entry.startsWith('chromium-'),
  );
  if (!browsers) throw new Error('The installation has no Chromium folder.');
  const manifest = {
    version,
    commit,
    shell,
    browsers,
    file: `${name}.tar.gz`,
    sha512: createHash('sha512').update(bytes).digest('base64'),
    size: bytes.length,
    entries: listing.split('\n').filter(Boolean).length,
  };
  await writeFile(join(output, `${name}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
};
