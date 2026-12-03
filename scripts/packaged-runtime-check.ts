import { spawn, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { legacyTracker } from '../packages/board/test/fixtures/legacy-tracker.ts';
import { packet } from '../packages/board/test/fixtures/packet.ts';
import { renderArtifacts } from '../packages/packet/src/artifacts.ts';
import { runtimeExternals } from './bundle-runtime.ts';
import { countFiles } from './installer-runtime.ts';

// The expected bundled runtime is about 1,370 files with Chromium. The gate is reported, not
// enforced, until one packaged build shows every file these checks load is still present.
const fileGate = 1500;
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
const executable = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name);

/** The installed layout: one flat bundle, its externals, the forwarder and nothing from sources. */
const checkLayout = async (runtime: string) => {
  const dist = await readdir(join(runtime, 'dist'), { withFileTypes: true });
  const problems = [
    dist.some((entry) => entry.isDirectory()) && 'dist/ has a subfolder',
    (await exists(join(runtime, 'node_modules/@pitchcrew'))) && 'workspace packages are installed',
    (await exists(join(runtime, 'node_modules/vite'))) && 'vite is installed',
    !(await exists(join(runtime, 'THIRD_PARTY_NOTICES.txt'))) && 'the notices file is missing',
    (await readdir(join(runtime, 'packages/orchestrator/src'))).join() !== 'cli.ts' &&
      'package sources were staged',
    ...(await Promise.all(
      runtimeExternals.map(
        async (name) =>
          !(await exists(join(runtime, 'node_modules', name))) && `${name} is missing`,
      ),
    )),
  ].filter(Boolean);
  if (problems.length) throw new Error(`Bundled runtime layout: ${problems.join('; ')}.`);
  const files = await countFiles(runtime);
  if (files > fileGate)
    console.warn(`The bundled runtime has ${files} files, above the ${fileGate}-file gate.`);
  return files;
};

/**
 * The daemon as the login service starts it: through the legacy forwarder, outside Electron's
 * environment, with System32 as PATH. Checks the UI, the build identity, a bounded Node worker,
 * the per-run MCP entry and external MCP through the forwarder.
 */
const checkDaemon = async (runtime: string, scratch: string) => {
  const home = join(scratch, 'home');
  await mkdir(home, { recursive: true });
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...(process.platform === 'win32'
      ? { SystemRoot: process.env.SystemRoot, PATH: 'C:\\Windows\\System32' }
      : { PATH: '/usr/bin:/bin' }),
    HOME: home,
    USERPROFILE: home,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    TMPDIR: process.env.TMPDIR,
    PITCHCREW_UPDATE_CHECKS: '0',
    PITCHCREW_SEED_SKILLS: '0',
    PITCHCREW_POSTHOG_DISABLED: '1',
  };
  const bun = join(runtime, 'bun', executable('bun'));
  const forwarder = 'packages/orchestrator/src/cli.ts';
  const args = ['--no-env-file', '--no-install'];
  const daemon = spawn(bun, [...args, forwarder, '--home', home, '--port', String(port)], {
    cwd: runtime,
    env,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i++) {
      const health = await fetch(`${url}/api/health`)
        .then((response) => response.json())
        .catch(() => null);
      if (health?.ready) break;
      if (i > 1200) throw new Error('The bundled daemon did not become ready.');
      await new Promise((done) => setTimeout(done, 50));
    }
    const page = await fetch(url);
    if (page.status !== 200 || !(await page.text()).includes('<div id="root"'))
      throw new Error('The bundled daemon did not serve the built UI.');
    const headers = {
      cookie: page.headers.get('set-cookie')?.split(';')[0] ?? '',
      'x-pitchcrew-client': 'ui',
      'content-type': 'application/json',
    };
    const { commit } = JSON.parse(await readFile(join(runtime, 'build-info.json'), 'utf8'));
    const updates = await fetch(`${url}/api/app-updates`, { headers }).then((r) => r.text());
    if (!updates.includes(commit)) throw new Error('The bundled daemon lost its build identity.');
    const database = join(scratch, 'fixture.db');
    legacyTracker(database);
    const conversion = await fetch(`${url}/api/tracking/import/database`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: (await readFile(database)).toString('base64') }),
    });
    if (conversion.status !== 200) throw new Error('The bounded database worker failed.');
    const mcp = spawnSync(bun, [...args, 'dist/mcp.js'], {
      cwd: runtime,
      env: { ...env, PITCHCREW_DAEMON_URL: url, PITCHCREW_RUN_TOKEN: 'fixture-token' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    // A fictional token is refused by the daemon, which proves the entry loaded and reached it.
    if (!mcp.stderr.includes('Cannot verify the scoped execution purpose'))
      throw new Error('The per-run MCP entry did not start.');
    spawnSync(bun, [...args, forwarder, 'mcp', 'enable', '--home', home], {
      cwd: runtime,
      env,
      timeout: 30_000,
    });
    const initialize = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'packaged-smoke', version: '1' },
      },
    };
    const serve = spawnSync(
      bun,
      [...args, forwarder, 'mcp', 'serve', '--home', home, '--port', String(port)],
      {
        cwd: runtime,
        env,
        input: `${JSON.stringify(initialize)}\n`,
        encoding: 'utf8',
        timeout: 15_000,
      },
    );
    if (!serve.stdout.includes('"serverInfo"'))
      throw new Error('External MCP did not initialize through the forwarder.');
  } finally {
    daemon.send?.('pitchcrew:stop');
    await new Promise((done) => {
      const timer = setTimeout(() => {
        daemon.kill();
        done(null);
      }, 10_000);
      daemon.once('exit', () => {
        clearTimeout(timer);
        done(null);
      });
    });
  }
};

/** The bundled Node workers read a DOCX, a PDF with Hebrew text and packet rules without tsx. */
const checkWorkers = async (runtime: string, scratch: string) => {
  const artifacts = await renderArtifacts(
    { ...packet, resume: `${packet.resume}\n\nשפות: עברית` },
    ['docx', 'pdf'],
    'formatted',
    { sources: ['resume'] },
  );
  for (const artifact of artifacts)
    await writeFile(join(scratch, artifact.name), Buffer.from(artifact.bytes, 'base64'));
  await writeFile(join(scratch, 'packet.json'), JSON.stringify(packet));
  const dist = pathToFileURL(join(runtime, 'dist/')).href;
  const script = `
    const { readFileSync } = await import('node:fs');
    const file = (name) => readFileSync(${JSON.stringify(scratch)} + '/' + name);
    const { attachmentText } = await import(${JSON.stringify(`${dist}node-attachment-text.mjs`)});
    const docx = await attachmentText(file('resume.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const { extractDocument } = await import(${JSON.stringify(`${dist}node-extract.mjs`)});
    const pdf = await extractDocument(file('resume.pdf'), 'application/pdf', []);
    const { checkPacket } = await import(${JSON.stringify(`${dist}node-rules.mjs`)});
    const rules = checkPacket(JSON.parse(file('packet.json')), [], { rules: [] });
    if (docx.text.length < 20 || !pdf.text.includes('עברית') || !Array.isArray(rules.findings)) process.exit(1);
  `;
  const result = spawnSync(
    join(runtime, 'node', executable('node')),
    ['--max-old-space-size=256', '--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 60_000 },
  );
  if (result.status !== 0) throw new Error(`Bundled Node workers failed: ${result.stderr}`);
};

/** Checks an installed runtime folder and returns its file count. */
export const checkBundledRuntime = async (runtime: string) => {
  const scratch = await mkdtemp(join(tmpdir(), 'pitchcrew-runtime-check-'));
  try {
    const files = await checkLayout(resolve(runtime));
    await checkDaemon(resolve(runtime), scratch);
    await checkWorkers(resolve(runtime), scratch);
    return files;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};
