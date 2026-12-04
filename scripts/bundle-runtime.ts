import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

interface BuildOutput {
  path: string;
}
interface BuildResult {
  success: boolean;
  logs: unknown[];
  outputs: BuildOutput[];
  metafile?: { inputs: Record<string, unknown> };
}
declare const Bun: { build(config: Record<string, unknown>): Promise<BuildResult> };

/** Packages the runtime loads from node_modules; everything else is bundled into dist/. */
export const runtimeExternals = [
  'better-sqlite3',
  'node-pty',
  'pdfjs-dist',
  'playwright',
  'playwright-core',
  'electron-updater',
];
// Only the development UI server loads these; the installed runtime does not ship them.
const developmentOnly = ['vite', '@fastify/middie'];
const entries = join(import.meta.dirname, 'bundle-entries');
const bunEntries = ['cli', 'mcp', 'launcher', 'installer-worker'];
const nodeEntries = [
  'node-isolated-host',
  'node-database',
  'node-extract',
  'node-attachment-text',
  'node-rules',
  'node-sign-in-terminal',
];

/**
 * Bundles the daemon, MCP server, launcher and bounded workers into one flat dist/ folder, so
 * `new URL('../', import.meta.url)` is the runtime root from every output file.
 */
export const bundleRuntime = async (root: string, out: string) => {
  const dist = resolve(out);
  if (dirname(dist) === dist || !dist.endsWith(`${sep}dist`))
    throw new Error('Invalid runtime bundle folder.');
  await rm(dist, { recursive: true, force: true });
  const common = {
    root,
    outdir: dist,
    format: 'esm',
    splitting: true,
    sourcemap: 'none',
    minify: false,
    metafile: true,
    external: [...runtimeExternals, ...developmentOnly],
    define: { 'process.env.PITCHCREW_BUNDLE': '"1"' },
  };
  const results = [
    await Bun.build({
      ...common,
      entrypoints: bunEntries.map((name) => join(entries, `${name}.ts`)),
      target: 'bun',
      naming: { entry: '[name].[ext]', chunk: '[name]-[hash].[ext]' },
    }),
    await Bun.build({
      ...common,
      entrypoints: nodeEntries.map((name) => join(entries, `${name}.ts`)),
      target: 'node',
      naming: { entry: '[name].mjs', chunk: 'node-[name]-[hash].mjs' },
    }),
  ];
  for (const result of results)
    if (!result.success) throw new AggregateError(result.logs, 'Runtime bundle failed.');
  const outputs = results.flatMap((result) => result.outputs.map((output) => output.path));
  for (const output of outputs)
    if (dirname(resolve(output)) !== dist)
      throw new Error(`Runtime bundle output is outside dist/: ${output}`);
  for (const name of await readdir(dist))
    if ((await stat(join(dist, name))).isDirectory())
      throw new Error(`Runtime bundle created a subfolder: ${name}`);
  const inputs = results.flatMap((result) => Object.keys(result.metafile?.inputs ?? {}));
  await writeFile(join(dist, '..', 'THIRD_PARTY_NOTICES.txt'), await notices(root, inputs));
  return outputs;
};

/** One notice per bundled npm package, with its licence text when the package ships one. */
const notices = async (root: string, inputs: string[]) => {
  // Package folder by name; inputs can sit in Bun's isolated store below node_modules/.bun.
  const packages = new Map<string, string>();
  for (const input of inputs) {
    const start = input.lastIndexOf('node_modules');
    const match = /^node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(input.slice(start));
    if (start !== -1 && match)
      packages.set(
        match[1].replaceAll('\\', '/'),
        resolve(root, input.slice(0, start), 'node_modules', match[1]),
      );
  }
  const sections: string[] = [];
  for (const [name, folder] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
    const metadata = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as {
      version?: string;
      license?: string;
    };
    const files = await readdir(folder).catch(() => []);
    const licence = files.find((file) => /^(licen[cs]e|copying)/i.test(file));
    const text = licence ? await readFile(join(folder, licence), 'utf8') : '';
    sections.push(
      `${name}@${metadata.version ?? ''} (${metadata.license ?? 'see package'})\n\n${text.trim()}`,
    );
  }
  return `Third-party software bundled into the Pitchcrew runtime.\n\n${sections.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`;
};

if (import.meta.main) {
  const root = resolve('.');
  const outputs = await bundleRuntime(
    root,
    process.argv[2] ?? join(root, 'dist/runtime-bundle/dist'),
  );
  console.log(`Bundled ${outputs.length} runtime files.`);
}
