import { fork, spawn, spawnSync } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { legacyTracker } from '../packages/board/test/fixtures/legacy-tracker.ts';
import { packet } from '../packages/board/test/fixtures/packet.ts';
import {
  decodeWorkerValue,
  encodeWorkerValue,
} from '../packages/core/src/isolated-worker-codec.ts';
import { defaultCapabilities } from '../packages/core/src/roles.ts';
import { renderArtifacts } from '../packages/packet/src/artifacts.ts';
import { runtimeExternals } from './bundle-runtime.ts';
import { countFiles } from './installer-runtime.ts';

// The expected bundled runtime is about 1,370 files with Chromium. The gate is reported, not
// enforced, until one packaged build shows every file these checks load is still present.
const fileGate = 1500;
// The packet the fixture runtime checks and attaches: a Hebrew line needs the installed font.
const hebrewPacket = { ...packet, resume: `${packet.resume}\n\nשפות: עברית` };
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
  console.log(`The bundled runtime has ${files} files (gate ${fileGate}, reported only).`);
  if (files > fileGate)
    console.warn(`The bundled runtime has ${files} files, above the ${fileGate}-file gate.`);
  return files;
};

/**
 * A fixture Pi CLI at a user-configured executable path. On Windows it is an npm-style shim, which
 * the daemon runs through its bundled Node; elsewhere a shell script starts that Node.
 */
const fixtureRuntime = async (runtime: string, scratch: string) => {
  const folder = join(scratch, 'fixture-runtime');
  const script = join(folder, 'node_modules', 'pi-fixture');
  await mkdir(script, { recursive: true });
  await cp(join(import.meta.dirname, 'packaged-runtime-fixture.mjs'), join(script, 'cli.mjs'));
  await writeFile(join(script, 'packet.json'), JSON.stringify(hebrewPacket));
  const evidence = join(script, 'evidence.json');
  if (process.platform === 'win32') {
    const shim = join(folder, 'pi.cmd');
    await writeFile(shim, '@ECHO off\r\n"%dp0%\\node_modules\\pi-fixture\\cli.mjs" %*\r\n');
    return { executable: shim, evidence };
  }
  const shim = join(folder, 'pi');
  const node = join(runtime, 'node', 'node');
  await writeFile(shim, `#!/bin/sh\nexec '${node}' '${join(script, 'cli.mjs')}' "$@"\n`, {
    mode: 0o755,
  });
  return { executable: shim, evidence };
};

/**
 * The daemon as the login service starts it: through the legacy forwarder, outside Electron's
 * environment, with System32 as PATH and no browser path. Checks the UI, the build identity, the
 * bounded database worker, then a chat turn on a fixture runtime: the daemon grants it a scoped
 * run, and through MCP it renders and verifies a Hebrew PDF with the installed fonts, runs packet
 * rules and reads a DOCX in the bounded Node workers. Then the daemon opens Chromium from its own
 * bundled path, and external MCP initializes through the forwarder.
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
    const call = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      if (!response.ok)
        throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
      return response.json() as Promise<T>;
    };
    const fixture = await fixtureRuntime(runtime, scratch);
    await call('/api/runtimes/pi/setup', 'PUT', { executable: fixture.executable });
    // A pattern rule runs in the bounded rules worker; a rule without patterns would not.
    await call('/api/packet-rules', 'PUT', {
      version: 1,
      rules: [
        {
          id: 'fixture-pattern',
          kind: 'pattern',
          severity: 'warn',
          documents: ['resume'],
          pattern: 'React',
        },
      ],
    });
    const { roles } = await call<{ roles: Record<string, unknown>[] }>('/api/snapshot');
    const writer = roles.find((role) => role.id === 'writer')!;
    await call('/api/roles/writer', 'PUT', {
      ...writer,
      runtime: 'pi',
      model: '',
      reasoning: null,
      enabled: true,
      capabilities: {
        ...defaultCapabilities,
        ...(writer.capabilities as object),
        computerUse: true,
      },
    });
    const [docx] = await renderArtifacts(hebrewPacket, ['docx'], 'formatted', {
      sources: ['resume'],
    });
    await call('/api/conversations/writer/messages', 'POST', {
      content: 'Run the packaged runtime checks.',
      attachments: [{ name: 'resume.docx', data: docx!.bytes }],
    });
    let result: Record<string, unknown> | undefined;
    for (let i = 0; !result; i++) {
      result = await readFile(fixture.evidence, 'utf8').then(JSON.parse, () => undefined);
      if (!result && i > 1200) throw new Error('The fixture runtime did not report.');
      if (!result) await new Promise((done) => setTimeout(done, 100));
    }
    const documents = result.documents as { name: string; status: string }[] | undefined;
    const findings = result.findings as string[] | undefined;
    const problems = [
      result.error && `the fixture turn failed (${result.error})`,
      result.server !== 'pitchcrew-mcp-server' && 'the scoped MCP server did not initialize',
      !(result.tools as string[] | undefined)?.includes('pitchcrew_lint_packet') &&
        'the scoped MCP server lists no packet tools',
      documents?.find((report) => report.name === 'resume.pdf')?.status !== 'verified' &&
        'the Hebrew PDF did not render and verify',
      !findings?.includes('fixture-pattern') && 'the packet rules worker found no match',
      findings?.includes('packet-rules') && 'the packet rules worker failed',
      result.attachmentHebrew !== true && 'the DOCX worker did not read the attachment',
    ].filter(Boolean);
    if (problems.length) throw new Error(`Bundled daemon workers: ${problems.join('; ')}.`);
    const browser = await call<{ ok: boolean; native: boolean }>(
      '/api/browser/writer/open?threadId=writer',
      'POST',
      {},
    );
    if (!browser.ok || browser.native) throw new Error('The bundled daemon did not open Chromium.');
    await call('/api/browser/writer/close?threadId=writer', 'POST', {});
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

/** Runs one module in the bundled Node helper the daemon starts for each bounded worker. */
const hostWorker = (runtime: string, source: string, maxOldGenerationSizeMb: number) =>
  new Promise<{ messages: unknown[]; errors: string[] }>((done) => {
    const child = fork(join(runtime, 'dist/node-isolated-host.mjs'), [], {
      execPath: join(runtime, 'node', executable('node')),
      execArgv: [],
      serialization: 'json',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    const messages: unknown[] = [];
    const errors: string[] = [];
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on('message', (message: { type?: string; value?: never; error?: never }) => {
      if (message.type === 'message') messages.push(decodeWorkerValue(message.value!));
      if (message.type === 'error') {
        const error = decodeWorkerValue(message.error!) as Error & { code?: string };
        errors.push(`${error.code ?? ''} ${error.message}`);
      }
    });
    child.once('spawn', () =>
      child.send({
        type: 'start',
        entry: `data:text/javascript,${encodeURIComponent(source)}`,
        options: encodeWorkerValue({ resourceLimits: { maxOldGenerationSizeMb } }),
      }),
    );
    child.once('close', () => {
      clearTimeout(timer);
      done({ messages, errors });
    });
  });

/** The bundled helper applies the heap limit it is given, and a worker over it is stopped. */
const checkWorkerHost = async (runtime: string) => {
  const limits = await hostWorker(
    runtime,
    "import { parentPort, resourceLimits } from 'node:worker_threads'; parentPort.postMessage(resourceLimits.maxOldGenerationSizeMb);",
    256,
  );
  if (limits.messages[0] !== 256)
    throw new Error('The bundled Node helper did not apply the worker heap limit.');
  const bounded = await hostWorker(
    runtime,
    'const kept = []; for (;;) kept.push(new Array(1e6).fill(kept.length));',
    32,
  );
  if (!bounded.errors.some((error) => error.includes('ERR_WORKER_OUT_OF_MEMORY')))
    throw new Error('The bundled Node helper let a worker run past its heap limit.');
};

/** Checks an installed runtime folder and returns its file count. */
export const checkBundledRuntime = async (runtime: string) => {
  const scratch = await mkdtemp(join(tmpdir(), 'pitchcrew-runtime-check-'));
  try {
    const files = await checkLayout(resolve(runtime));
    await checkWorkerHost(resolve(runtime));
    await checkDaemon(resolve(runtime), scratch);
    return files;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};
