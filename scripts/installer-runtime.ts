import { cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Stages only what the frozen production install needs: the manifests, lockfile, Bun config and
 * dependency patches. The daemon, MCP server and workers ship as the bundle in dist/.
 */
export const stageRuntimeSources = async (root: string, runtime: string, files: string[]) => {
  for (const file of new Set(files)) {
    if (
      !/^packages\/[^/]+\/package\.json$/.test(file) &&
      !file.startsWith('patches/') &&
      !['package.json', 'bun.lock', 'bunfig.toml'].includes(file)
    )
      continue;
    const target = join(runtime, file);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(root, file), target);
  }
};

/**
 * After the install, the workspace manifests leave and the runtime keeps the built UI, the packet
 * fonts and the one-line forwarder that the login service task and pasted MCP configs start.
 */
export const stageRuntimePackages = async (root: string, runtime: string) => {
  await rm(join(runtime, 'packages'), { recursive: true, force: true });
  await cp(join(root, 'packages/ui/dist'), join(runtime, 'packages/ui/dist'), { recursive: true });
  await cp(join(root, 'packages/packet/fonts'), join(runtime, 'packages/packet/fonts'), {
    recursive: true,
  });
  await mkdir(join(runtime, 'packages/orchestrator/src'), { recursive: true });
  await writeFile(
    join(runtime, 'packages/orchestrator/src/cli.ts'),
    "import '../../../dist/cli.js';\n",
  );
};

/** Keeps the packages the bundle loads at run time, with their dependencies; removes the rest. */
export const pruneRuntimeDependencies = async (runtime: string, externals: string[]) => {
  runtime = await realpath(runtime);
  const modules = join(runtime, 'node_modules');
  const visited = new Set<string>();
  const needed = new Set<string>();
  const retainDependency = (folder: string) => {
    const path = relative(modules, folder);
    if (path.startsWith('..') || isAbsolute(path)) return;
    const parts = path.split(sep);
    needed.add(parts[0].startsWith('@') ? join(parts[0], parts[1]) : parts[0]);
  };
  const findDependency = async (folder: string, name: string) => {
    if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) throw new Error('Invalid dependency name.');
    for (let current = folder; current.startsWith(runtime); current = dirname(current)) {
      const candidate = join(current, 'node_modules', name);
      if (await lstat(join(candidate, 'package.json')).catch(() => null)) {
        const source = await realpath(candidate);
        const path = relative(runtime, source);
        if (path.startsWith('..') || isAbsolute(path))
          throw new Error('Runtime dependency escapes installation.');
        retainDependency(candidate);
        return source;
      }
      if (current === runtime) break;
    }
    return null;
  };
  const queue: string[] = [];
  for (const name of externals) {
    const folder = await findDependency(runtime, name);
    if (!folder) throw new Error(`Missing runtime dependency ${name}.`);
    queue.push(folder);
  }
  while (queue.length) {
    const folder = queue.pop()!;
    if (visited.has(folder)) continue;
    visited.add(folder);
    retainDependency(folder);
    const metadata = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    const required = metadata.dependencies ?? {};
    for (const name of Object.keys({
      ...required,
      ...metadata.optionalDependencies,
      ...metadata.peerDependencies,
    })) {
      const dependency = await findDependency(folder, name);
      if (dependency) queue.push(dependency);
      else if (name in required && !(name in (metadata.optionalDependencies ?? {})))
        throw new Error(`Missing runtime dependency ${name} in ${metadata.name}.`);
    }
  }
  const removeUnused = async (name: string) => {
    if (needed.has(name)) return;
    const target = resolve(modules, name);
    const path = relative(modules, target);
    if (!path || path.startsWith('..') || isAbsolute(path))
      throw new Error('Invalid dependency cleanup path.');
    await rm(target, { recursive: true, force: true });
  };
  for (const name of await readdir(modules)) {
    // Command shims point at removed packages; Bun's own metadata folders stay.
    if (name === '.bin') await rm(join(modules, name), { recursive: true, force: true });
    if (name.startsWith('.')) continue;
    if (name.startsWith('@')) {
      for (const entry of await readdir(join(modules, name))) await removeUnused(join(name, entry));
      if (!(await readdir(join(modules, name))).length)
        await rm(join(modules, name), { recursive: true });
    } else await removeUnused(name);
  }
};

// Package folders nothing at run time reads. legacy/build and standard_fonts stay for PDF.js.
const unusedFolders: Record<string, string[]> = {
  'better-sqlite3': ['deps', 'src'],
  'node-pty': ['src', 'scripts'],
  'pdfjs-dist': ['build', 'web', 'types', 'image_decoders', 'legacy/web', 'legacy/image_decoders'],
};
const unusedFile = (name: string) =>
  /\.d\.[cm]?ts$|\.map$/.test(name) || (name.endsWith('.md') && !/^licen[cs]e/i.test(name));

// C++ headers that native packages declare as dependencies but only their builds read.
const buildOnlyPackages = new Set(['node-addon-api']);

/** Removes type declarations, source maps, documentation, tests and unused package parts. */
export const pruneRuntimeFiles = async (runtime: string) => {
  const modules = join(await realpath(runtime), 'node_modules');
  const visit = async (folder: string, packageName?: string): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true });
    if (packageName !== undefined && entries.some((entry) => entry.name === 'package.json'))
      for (const name of ['test', 'docs', ...(unusedFolders[packageName] ?? [])])
        await rm(join(folder, name), { recursive: true, force: true });
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        const scoped = basename(folder).startsWith('@');
        // A folder directly in node_modules (or in a scope there) is a package root.
        const child =
          basename(folder) === 'node_modules'
            ? entry.name
            : scoped && basename(dirname(folder)) === 'node_modules'
              ? `${basename(folder)}/${entry.name}`
              : undefined;
        if (child && buildOnlyPackages.has(child)) await rm(path, { recursive: true, force: true });
        else await visit(path, child);
      } else if (unusedFile(entry.name)) await rm(path, { force: true });
    }
  };
  await visit(modules);
};

/** Counts files below a folder, for the installer size gate. */
export const countFiles = async (folder: string): Promise<number> => {
  let count = 0;
  for (const entry of await readdir(folder, { withFileTypes: true }))
    count += entry.isDirectory() ? await countFiles(join(folder, entry.name)) : 1;
  return count;
};
