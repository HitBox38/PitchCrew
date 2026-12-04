/**
 * The side-by-side update spike (C2-0), T1–T12. Runs only on a disposable GitHub Windows runner
 * (`.github/workflows/sxs-spike.yml`) after build.ts: it installs builds on a separate VHD volume,
 * registers the login task, kills processes by PID and uninstalls. Never run it anywhere else.
 * Every check records its outcome in `evidence/results.json` and the run continues.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import {
  updateState,
  type VersionsState,
} from '../../packages/orchestrator/src/install-versions.ts';
import {
  answerSetupDialogs,
  asList,
  displayVersion,
  evidence,
  exec,
  fakeCommit,
  feed,
  health,
  hold,
  killTree,
  log,
  mcpClient,
  port,
  powershell,
  processesUnder,
  readEvents,
  registrySnapshot,
  servingBuild,
  shortcuts,
  sleep,
  spikeRoot,
  system32,
  taskXml,
  waitFor,
  waitForEvent,
  waitForNoDaemon,
  waitForVersion,
  type UpdateEvent,
} from './lib.ts';

const install = 'V:\\Pitchcrew';
const exe = join(install, 'Pitchcrew.exe');
const resources = join(install, 'resources');
const versions = join(resources, 'versions');
const bun = join(resources, 'runtime', 'bun', 'bun.exe');
const forwarder = join(resources, 'runtime', 'packages', 'orchestrator', 'src', 'cli.ts');
const flags = ['--no-env-file', '--no-install'];
const data = join(homedir(), '.pitchcrew');
const events = join(evidence, 'updates.jsonl');
const go = join(evidence, 'go');
const builds = join(spikeRoot, 'builds');
const updaterCache = join(process.env.LOCALAPPDATA ?? '', 'pitchcrew-updater');
const schtasks = join(system32, 'schtasks.exe');
const setupA = join(builds, 'A', 'Pitchcrew-1.90.0-win-x64.exe');
const setupD = join(builds, 'D', 'Pitchcrew-1.93.0-win-x64.exe');
const fixtureCompany = 'Fixture Labs';

interface Result {
  id: string;
  title: string;
  pass: boolean | null;
  ms: number;
  [key: string]: unknown;
}
const results: Result[] = [];
const expect = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const record = async (id: string, title: string, check: () => Promise<Record<string, unknown>>) => {
  const started = Date.now();
  let result: Result;
  try {
    result = { id, title, pass: true, ms: 0, ...(await check()) };
  } catch (error) {
    result = {
      id,
      title,
      pass: false,
      ms: 0,
      error: error instanceof Error ? error.message : String(error),
      // The job log keeps these even when the evidence upload does not run.
      recentEvents: readEvents(events).slice(-20),
    };
    // A window left open would turn the next scenario's launch into a second instance.
    await closeApps().catch(() => {});
  }
  result.ms = Date.now() - started;
  results.push(result);
  log(`${id} ${result.pass === false ? 'FAILED' : result.pass ? 'passed' : 'skipped'}`, result);
  await writeFile(join(evidence, 'results.json'), JSON.stringify(results, null, 2));
};
const skip = (reason: string) => ({ pass: null, reason });

const serve = (config: Record<string, unknown>) =>
  writeFile(join(spikeRoot, 'releases', 'server.json'), JSON.stringify(config));

/** Starts the installed app as its shortcut does, with the spike's evidence and update steps. */
const launch = (steps = '', from = '') => {
  const child = spawn(exe, [], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      PITCHCREW_E2E_FILE: join(spikeRoot, 'app', 'result.json'),
      PITCHCREW_UPDATE_E2E: events,
      PITCHCREW_UPDATE_FEED: feed,
      PITCHCREW_UPDATE_E2E_FROM: from,
      PITCHCREW_UPDATE_E2E_STEPS: steps,
      PITCHCREW_UPDATE_E2E_GO: go,
    },
  });
  child.unref();
  return Date.now();
};
const event = (
  after: number,
  match: (event: UpdateEvent) => boolean,
  what: string,
  timeout = 120_000,
) => waitForEvent(events, (entry) => entry.at >= after && match(entry), what, timeout);
const eventsSince = (after: number) => readEvents(events).filter((entry) => entry.at >= after);

const electronProcesses = async () =>
  asList<{ ProcessId: number; ExecutablePath: string; CommandLine: string }>(
    await processesUnder(install),
  ).filter((entry) => basename(entry.ExecutablePath).toLowerCase() === 'pitchcrew.exe');

/** Kills every app window process tree; the login task's daemon keeps running. */
const closeApps = async () => {
  for (const entry of await electronProcesses()) await killTree(entry.ProcessId);
  await waitFor('app processes to exit', async () => !(await electronProcesses()).length, 60_000);
};
const screenshot = (name: string) =>
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save($env:SHOT)`,
    { SHOT: join(evidence, name) },
  ).catch(() => {});

/** Stops the login task's daemon as the update handoff does: end the task, then its daemon. */
const stopTask = async (cli = forwarder, runtime = bun) => {
  const stop = await exec(runtime, [...flags, cli, 'service', 'stop']);
  await waitForNoDaemon(60_000).catch(async (error: unknown) => {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} service stop ${stop.code}: ${(stop.stderr || stop.stdout).slice(-500)}; answering ${JSON.stringify(await health(500))}; daemons ${JSON.stringify((await daemonProcesses()).map((entry) => entry.CommandLine))}`,
    );
  });
};

const readState = (): VersionsState | null => {
  try {
    return JSON.parse(readFileSync(join(versions, 'state.json'), 'utf8')) as VersionsState;
  } catch {
    return null;
  }
};

/** Samples daemon health and executables under watched folders until stopped. */
const watch = (folders: string[]) => {
  let running = true;
  const unhealthy: string[] = [];
  const executed = new Set<string>();
  const done = (async () => {
    while (running) {
      const value = await health(1000);
      if (!value?.ready) unhealthy.push(new Date().toISOString());
      for (const folder of folders)
        for (const entry of asList<{ ExecutablePath: string }>(await processesUnder(folder)))
          executed.add(entry.ExecutablePath);
      await sleep(500);
    }
  })();
  return async () => {
    running = false;
    await done;
    return { unhealthySamples: unhealthy.length, executed: [...executed] };
  };
};

const daemonProcesses = async () =>
  asList<{ ProcessId: number; ExecutablePath: string; CommandLine: string }>(
    await processesUnder(install),
  ).filter(
    (entry) =>
      basename(entry.ExecutablePath).toLowerCase() === 'bun.exe' &&
      /cli\.(ts|js)/.test(entry.CommandLine ?? '') &&
      !/\smcp(\s|$)/.test(entry.CommandLine ?? '') &&
      !/launcher\.js/.test(entry.CommandLine ?? ''),
  );

let baseline: { task: string; shortcuts: unknown; registry: unknown } | undefined;
let mcp: ReturnType<typeof mcpClient> | undefined;
const fixtureRead = async () => {
  expect(mcp, 'no MCP process');
  const listed = JSON.stringify(await mcp!.call('pitchcrew_list_jobs', { query: fixtureCompany }));
  expect(listed.includes('Update Spike Engineer'), `MCP read failed: ${listed.slice(0, 300)}`);
  return true;
};

await mkdir(join(spikeRoot, 'app'), { recursive: true });

await record('T0', 'The install volume is separate from %TEMP%', async () => {
  const serial = (drive: string) =>
    powershell(
      `(Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${drive}'").VolumeSerialNumber`,
    );
  const temp = (process.env.TEMP ?? 'C:\\').slice(0, 2).toUpperCase();
  const [install, scratch] = [await serial('V:'), await serial(temp)];
  expect(
    install && scratch && install !== scratch,
    `same volume serial ${install} for V: and ${temp}`,
  );
  return { install, temp: scratch, tempDrive: temp };
});

await record('T1', 'Install A silently on the VHD and register the login task', async () => {
  const started = Date.now();
  const setup = await exec(setupA, ['/S', `/D=${install}`]);
  expect(setup.code === 0, `installer exited ${setup.code}`);
  const installMs = Date.now() - started;
  for (const path of [
    join(versions, '1.90.0', 'runtime', 'dist', 'cli.js'),
    join(versions, '1.90.0', 'runtime', 'desktop', 'dist', 'main.mjs'),
    forwarder,
    bun,
    join(resources, 'runtime', 'bunfig.toml'),
  ])
    expect(existsSync(path), `missing ${path}`);
  expect(
    (await readdir(join(resources, 'browsers'))).some((name) => name.startsWith('chromium-')),
    'no shared Chromium',
  );
  const service = await exec(bun, [...flags, forwarder, 'service', 'install']);
  expect(service.code === 0, `service install: ${service.stderr}`);
  await waitForVersion('1.90.0');
  baseline = {
    task: await taskXml(),
    shortcuts: await shortcuts(),
    registry: await registrySnapshot(),
  };
  await writeFile(join(evidence, 'task-a.xml'), baseline.task);
  expect(!baseline.task.includes('\\versions\\'), 'the task names a versioned path');
  return { installMs, displayVersion: await displayVersion(), shortcuts: baseline.shortcuts };
});

await record(
  'T2',
  'A runs; MCP reads the fixture board through the forwarder; the daemon opens Chromium',
  async () => {
    const started = launch();
    await event(
      started,
      (entry) => entry.event === 'usable' && entry.version === '1.90.0',
      'A usable',
    );
    const enable = await exec(bun, [...flags, forwarder, 'mcp', 'enable', '--write']);
    expect(enable.code === 0, `mcp enable: ${enable.stderr}`);
    mcp = mcpClient(bun, forwarder);
    await mcp.initialize();
    const created = JSON.stringify(
      await mcp.call('pitchcrew_create_job', {
        company: fixtureCompany,
        title: 'Update Spike Engineer',
        description:
          'A fictional posting used only by the update check.\n\nBuild reliable desktop software, keep releases small and test every update path on Windows.',
      }),
    );
    await fixtureRead();
    const session = await servingBuild();
    const browser = (await fetch(
      `http://127.0.0.1:${port}/api/browser/writer/open?threadId=writer`,
      {
        method: 'POST',
        headers: { ...session.headers, 'content-type': 'application/json' },
        body: '{}',
      },
    ).then((response) => response.json())) as { ok?: boolean; native?: boolean };
    const processes = asList<{ ExecutablePath: string }>(await processesUnder(install)).map(
      (entry) => entry.ExecutablePath,
    );
    return { created: created.slice(0, 200), browser, processes };
  },
);

await record('T3a', 'A tampered runtime archive is rejected without a stage', async () => {
  await closeApps();
  await serve({ latest: 'B', tamper: true });
  const stop = watch([updaterCache, versions]);
  const started = launch('check,download', '1.90.0');
  await event(
    started,
    (entry) => entry.event === 'manifest' && entry.accepted === true,
    'manifest accepted',
  );
  await event(
    started,
    (entry) => entry.event === 'state' && entry.status === 'error',
    'download error',
  );
  const watched = await stop();
  const left = (await readdir(versions)).filter((name) => name.startsWith('.stage-'));
  expect(!left.length, `stage files left: ${left.join(', ')}`);
  expect(!watched.unhealthySamples, `A unhealthy ${watched.unhealthySamples} times`);
  expect(!watched.executed.length, `executed: ${watched.executed.join(', ')}`);
  expect((await taskXml()) === baseline?.task, 'task XML changed');
  return watched;
});

await record(
  'T3b',
  'A release without a runtime manifest takes the installer path, inertly',
  async () => {
    await closeApps();
    await serve({ latest: 'B', omitManifest: true });
    const stop = watch([updaterCache, versions]);
    const started = launch('check,download', '1.90.0');
    await event(
      started,
      (entry) => entry.event === 'manifest' && entry.accepted === false,
      'manifest refused',
    );
    await event(
      started,
      (entry) => entry.event === 'state' && entry.status === 'downloaded',
      'installer downloaded',
    );
    const watched = await stop();
    expect(!watched.executed.length, `executed: ${watched.executed.join(', ')}`);
    expect(!existsSync(join(versions, '1.91.0')), 'a version was staged');
    expect((await taskXml()) === baseline?.task, 'task XML changed');
    expect(
      !eventsSince(started).some(
        (entry) => entry.status === 'verifying' || entry.status === 'staging',
      ),
      'staged anyway',
    );
    await closeApps();
    return watched;
  },
);

let releaseHold: (() => Promise<void>) | undefined;
let usableB: UpdateEvent | undefined;
let switchStarted = 0;
await record('T4', 'Download and stage B while A keeps running', async () => {
  // A failed T3b leaves its window open; a second instance would only focus it.
  await closeApps();
  await serve({ latest: 'B' });
  await rm(go, { force: true });
  // T8: an old-version file stays in use (no delete sharing, like a mapped native module).
  releaseHold = await hold(join(versions, '1.90.0', 'runtime', 'build-info.json'));
  const stop = watch([updaterCache, versions]);
  switchStarted = launch('check,download,wait,install', '1.90.0');
  const download = await event(
    switchStarted,
    (entry) => entry.event === 'step' && entry.step === 'download',
    'download step',
  );
  const staged = await event(
    switchStarted,
    (entry) => entry.event === 'state' && entry.status === 'downloaded',
    'B staged',
  );
  const watched = await stop();
  const steps = [
    ...new Set(
      eventsSince(switchStarted)
        .filter((entry) => entry.event === 'state')
        .map((entry) => entry.status),
    ),
  ];
  const stage = (await readdir(versions)).find((name) => /^\.stage-1\.91\.0-\d+$/.test(name));
  expect(
    !!stage && existsSync(join(versions, stage, 'runtime', 'desktop', 'dist', 'main.mjs')),
    'B not staged',
  );
  // Unconfirmed, it is not a version any start can pick.
  expect(!existsSync(join(versions, '1.91.0')), 'B bootable before the restart was confirmed');
  expect(!watched.unhealthySamples, `A unhealthy ${watched.unhealthySamples} times`);
  expect(!watched.executed.length, `executed: ${watched.executed.join(', ')}`);
  expect((await taskXml()) === baseline?.task, 'task XML changed');
  expect(
    JSON.stringify(await registrySnapshot()) === JSON.stringify(baseline?.registry),
    'registry changed',
  );
  expect(
    JSON.stringify(await shortcuts()) === JSON.stringify(baseline?.shortcuts),
    'shortcuts changed',
  );
  return { downloadToStageReadyMs: staged.at - download.at, steps, state: readState() };
});

await record('T5', 'Restart to update switches to B with stable entry points', async () => {
  await writeFile(go, '');
  const install = await event(
    switchStarted,
    (entry) => entry.event === 'step' && entry.step === 'install',
    'install step',
  );
  usableB = await event(
    switchStarted,
    (entry) => entry.event === 'usable' && entry.version === '1.91.0',
    'B usable',
  );
  const serving = await servingBuild();
  expect(
    serving.current.commit === fakeCommit('1.91.0'),
    `serving ${JSON.stringify(serving.current)}`,
  );
  expect(serving.ui, 'UI not served');
  expect((await taskXml()) === baseline?.task, 'task XML changed');
  await waitFor('DisplayVersion 1.91.0', async () => (await displayVersion()) === '1.91.0', 60_000);
  const cleanup = await event(
    switchStarted,
    (entry) => entry.event === 'cleanup',
    'cleanup',
    60_000,
  );
  await fixtureRead();
  const config = await exec(bun, [...flags, forwarder, 'mcp', 'config']);
  expect(
    config.stdout.includes('orchestrator') && !config.stdout.includes('versions'),
    `mcp config: ${config.stdout}`,
  );
  await exec(schtasks, ['/End', '/TN', 'Pitchcrew']);
  await sleep(2000);
  await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
  await waitForVersion('1.91.0');
  await closeApps();
  const links = (await shortcuts()) as Array<{
    path: string;
    target: string;
    appUserModelId: string;
  }>;
  expect(
    links.length && links.every((link) => link.target.toLowerCase() === exe.toLowerCase()),
    'shortcut targets changed',
  );
  expect(
    JSON.stringify(links) === JSON.stringify(baseline?.shortcuts),
    'shortcuts or AppUserModelID changed',
  );
  await powershell('Start-Process -FilePath $env:LINK', { LINK: links[0].path });
  await waitFor('shortcut launch', async () => (await electronProcesses()).length > 0, 60_000);
  await waitForVersion('1.91.0');
  await closeApps();
  return {
    confirmToUsableMs: usableB.at - install.at,
    cleanup,
    displayVersion: await displayVersion(),
    mcpConfig: config.stdout.trim(),
  };
});

await record(
  'T8',
  'A version with a file in use is kept, then deleted at a later start',
  async () => {
    // B's first start, not A's own cleanup when T4 launched it.
    const kept = eventsSince(switchStarted).find(
      (entry) => entry.event === 'cleanup' && entry.pid === usableB?.pid,
    );
    expect(
      kept && (kept.kept as string[]).includes('1.90.0'),
      `cleanup did not keep A: ${JSON.stringify(kept)}`,
    );
    await releaseHold?.();
    const started = launch();
    const cleanup = await event(
      started,
      (entry) => entry.event === 'cleanup',
      'cleanup at the next start',
      120_000,
    );
    expect(
      (cleanup.removed as string[]).includes('1.90.0'),
      `A not removed: ${JSON.stringify(cleanup)}`,
    );
    expect(!existsSync(join(versions, '1.90.0')), 'A folder still exists');
    await fixtureRead();
    await closeApps();
    return { cleanup };
  },
);

await record('T6', 'A trial whose daemon exits before the board rolls back to B', async () => {
  await serve({ latest: 'C1' });
  const started = launch('check,download,install', '1.91.0');
  const switched = await event(
    started,
    (entry) => entry.event === 'switch' && entry.to === '1.92.0',
    'switch to C1',
  );
  await event(
    started,
    (entry) => entry.event === 'started' && entry.version === '1.92.0',
    'C1 started',
    120_000,
  );
  const rollback = await event(
    started,
    (entry) => entry.event === 'rolled-back' && entry.version === '1.92.0',
    'rollback',
    400_000,
  );
  // B's first launch in this scenario was usable too; wait for the restarted one.
  const usable = await event(
    rollback.at,
    (entry) => entry.event === 'usable' && entry.version === '1.91.0',
    'B usable again',
    400_000,
  );
  const serving = await servingBuild();
  expect(
    serving.current.commit === fakeCommit('1.91.0'),
    `serving ${JSON.stringify(serving.current)}`,
  );
  expect(!existsSync(join(data, 'update-restart.json')), 'update marker not cleared');
  expect(!existsSync(join(versions, '1.92.0', '.board-opened')), 'C1 opened the board');
  await closeApps();
  return { switchToUsableMs: usable.at - switched.at, outcome: usable.outcome, state: readState() };
});

await record(
  'T6b',
  'A trial that fails after opening the board shows an error and keeps B',
  async () => {
    await serve({ latest: 'C2' });
    const started = launch('check,download,install', '1.91.0');
    const failed = await event(
      started,
      (entry) => entry.event === 'failed' && entry.version === '1.92.1',
      'C2 failure',
      400_000,
    );
    expect(
      String(failed.message).includes('already opened your board'),
      `message: ${failed.message}`,
    );
    expect(
      !eventsSince(started).some((entry) => entry.event === 'rolled-back'),
      'rolled back across a board open',
    );
    expect(existsSync(join(versions, '1.91.0', 'runtime')), 'B folder removed');
    const state = readState();
    // Recover as a reinstall of B would, so later checks start from B.
    await closeApps().catch(() => {});
    await stopTask().catch(() => {});
    updateState(resources, () => ({ current: '1.91.0' }));
    await rm(join(versions, '1.92.1'), { recursive: true, force: true });
    return { message: failed.message, state };
  },
);

await record('T7a', 'Killing the trial window before its board opens goes back to B', async () => {
  await serve({ latest: 'C3' });
  const started = launch('check,download,install', '1.91.0');
  const trial = await event(
    started,
    (entry) => entry.event === 'started' && entry.version === '1.92.2',
    'C3 started',
    300_000,
  );
  // C3's daemon waits 20 s before its board step.
  await waitFor('C3 daemon', async () => (await daemonProcesses()).length > 0, 60_000);
  await sleep(5000);
  await killTree(trial.pid);
  const relaunched = launch();
  const usable = await event(
    relaunched,
    (entry) => entry.event === 'usable',
    'usable after relaunch',
    400_000,
  );
  expect(usable.version === '1.91.0', `ran ${usable.version}`);
  await sleep(25_000);
  expect(
    !existsSync(join(versions, '1.92.2', '.board-opened')),
    'C3 opened the board after the rollback',
  );
  expect((await health())?.version === '1.91.0', 'B not serving');
  await closeApps();
  return { outcome: usable.outcome, state: readState() };
});

await record('T7', 'Killing the trial window after its board opened commits forward', async () => {
  await serve({ latest: 'C4' });
  const started = launch('check,download,install', '1.91.0');
  const trial = await event(
    started,
    (entry) => entry.event === 'started' && entry.version === '1.92.3',
    'C4 started',
    300_000,
  );
  await waitFor('C4 marker', () => existsSync(join(versions, '1.92.3', '.board-opened')), 120_000);
  await killTree(trial.pid);
  const relaunched = launch();
  const usable = await event(
    relaunched,
    (entry) => entry.event === 'usable',
    'usable after relaunch',
    400_000,
  );
  expect(
    usable.version === '1.92.3' && usable.outcome === 'committed',
    `ran ${usable.version} (${usable.outcome})`,
  );
  await closeApps();
  return { outcome: usable.outcome, state: readState() };
});

await record(
  'T7b',
  'The task and the app starting together during a trial run one daemon of one version',
  async () => {
    await serve({ latest: 'F' });
    const started = launch('check,download', '1.92.3');
    await event(
      started,
      (entry) => entry.event === 'state' && entry.status === 'downloaded',
      'F staged',
    );
    await closeApps();
    await stopTask();
    // Restart to update promotes the stage; this case starts the trial itself.
    const stage = (await readdir(versions)).find((name) => /^\.stage-1\.92\.5-\d+$/.test(name));
    expect(!!stage, 'F not staged');
    await rename(join(versions, stage!), join(versions, '1.92.5'));
    updateState(resources, () => ({
      current: '1.92.3',
      trial: { version: '1.92.5', commit: fakeCommit('1.92.5'), attempt: 0 },
    }));
    const [, relaunched] = await Promise.all([
      exec(schtasks, ['/Run', '/TN', 'Pitchcrew']),
      Promise.resolve(launch()),
    ]);
    const usable = await event(relaunched, (entry) => entry.event === 'usable', 'usable', 400_000);
    expect(usable.version === '1.92.5', `ran ${usable.version}`);
    await waitForVersion('1.92.5');
    const daemons = await daemonProcesses();
    expect(daemons.length === 1, `${daemons.length} daemons: ${JSON.stringify(daemons)}`);
    await waitFor('commit', () => readState()?.current === '1.92.5' && !readState()?.trial, 60_000);
    await closeApps();
    return { daemons: daemons.map((entry) => entry.CommandLine), state: readState() };
  },
);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

await record(
  'T7c',
  'A trial the login task still runs before its board opens is stopped by the rollback',
  async () => {
    await closeApps();
    await stopTask();
    // C5 holds the data folder for 40 s before its early listener, so health never names it.
    const payload = join(versions, '1.92.4');
    await rm(payload, { recursive: true, force: true });
    await mkdir(payload);
    const archive = join(spikeRoot, 'releases', 'C5', 'Pitchcrew-1.92.4-win-x64-runtime.tar.gz');
    const unpacked = await exec(join(system32, 'tar.exe'), ['-xzf', archive, '-C', payload]);
    expect(unpacked.code === 0, `C5 not unpacked: ${unpacked.stderr}`);
    // Its first start was counted already, so the next app start rolls it back.
    updateState(resources, () => ({
      current: '1.92.5',
      trial: { version: '1.92.4', commit: fakeCommit('1.92.4'), attempt: 1 },
    }));
    await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
    const lock = await waitFor(
      'the trial holding the data folder',
      () => {
        try {
          const value = JSON.parse(readFileSync(join(data, 'daemon.lock'), 'utf8')) as {
            pid: number;
            version?: string;
            startedAt: string;
          };
          // When the trial took the folder, by its own clock, not when this loop noticed.
          return value.version === '1.92.4' ? { ...value, at: Date.parse(value.startedAt) } : null;
        } catch {
          return null;
        }
      },
      15_000,
      100,
    );
    expect(alive(lock.pid), 'the trial does not run');
    expect(!(await health(1000)), 'the trial answered health before its rollback');
    const started = launch();
    const usable = await event(started, (entry) => entry.event === 'usable', 'usable', 400_000);
    expect(
      usable.version === '1.92.5' && usable.outcome === 'rolled-back',
      `ran ${usable.version} (${usable.outcome})`,
    );
    const rollback = eventsSince(started).find(
      (entry) => entry.event === 'phase' && entry.id === 'rollback',
    );
    expect(!!rollback, 'the launcher did not stop the trial');
    // Still inside the trial's silent 40 s: only its lock could have identified it.
    expect(
      rollback!.at - lock.at < 35_000,
      `the rollback began ${rollback!.at - lock.at} ms after the trial took the folder`,
    );
    expect(!alive(lock.pid), 'the trial daemon still runs');
    await waitForVersion('1.92.5');
    const serving = await servingBuild();
    expect(
      serving.current.commit === fakeCommit('1.92.5'),
      `serving ${JSON.stringify(serving.current)}`,
    );
    await closeApps();
    return { trialPid: lock.pid, rollbackAfterMs: rollback!.at - lock.at, state: readState() };
  },
);

/** Polls health for `ms` and lists every answer. */
const answersFor = async (ms: number) => {
  const since = Date.now();
  const answers: string[] = [];
  while (Date.now() - since < ms) {
    const value = await health(500);
    if (value) answers.push(`${Date.now() - since}ms ${value.version}`);
    await sleep(1000);
  }
  return answers;
};
/** The task's last start and result: a changed start time witnesses any run, even a short one. */
const taskRuns = async () => {
  const { stdout } = await exec(schtasks, ['/Query', '/TN', 'Pitchcrew', '/V', '/FO', 'LIST']);
  return {
    lastRun: /Last Run Time:\s*(.+)/.exec(stdout)?.[1]?.trim(),
    lastResult: /Last Result:\s*(\S+)/.exec(stdout)?.[1],
  };
};
/** Whether the task started since `before`, or a daemon answered, within `ms`. */
const restartsWithin = async (ms: number, before: Awaited<ReturnType<typeof taskRuns>>) => {
  const answers = await answersFor(ms);
  const after = await taskRuns();
  expect(before.lastRun && after.lastRun, `no scheduler evidence: ${JSON.stringify(after)}`);
  return {
    before,
    after,
    answers,
    restarted: !!answers.length || after.lastRun !== before.lastRun,
  };
};

await record(
  'T9b',
  "A crashed task daemon stays stopped once the update handoff's stop has run",
  async () => {
    const crash = async () => {
      if (!(await health(1000))) await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
      await waitForVersion('1.92.5');
      const [daemon] = await daemonProcesses();
      expect(daemon, 'no task daemon');
      // A forced exit fails the task, so its one-minute restart-on-failure policy applies.
      await exec(join(system32, 'taskkill.exe'), ['/F', '/PID', String(daemon!.ProcessId)]);
      await waitForNoDaemon(60_000);
    };
    await closeApps();
    // Control: what the policy does to a crash on its own. When it never restarts a crashed
    // daemon there is no pending restart to race, so the hazard below cannot occur; recorded.
    await crash();
    const alone = await restartsWithin(75_000, await taskRuns());
    // The hazard: a crash just before "Restart to update", whose pending restart would start the
    // old daemon while the installer replaces its files. The baseline precedes the stop.
    await crash();
    const crashed = await taskRuns();
    const stop = await exec(bun, [...flags, forwarder, 'service', 'stop']);
    expect(stop.code === 0, `service stop exited ${stop.code}: ${stop.stderr.slice(-300)}`);
    const afterStop = await restartsWithin(75_000, crashed);
    expect(!afterStop.restarted, `the task restarted: ${JSON.stringify(afterStop)}`);
    await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
    await waitForVersion('1.92.5');
    return { restartedAlone: alone.restarted, alone, afterStop };
  },
);

await record(
  'T9',
  'A different shell goes through the installer: progress page, no clicks, data intact',
  async () => {
    await serve({ latest: 'D', otherShell: true });
    const started = launch('check,download,install', '1.92.5');
    await event(
      started,
      (entry) => entry.event === 'manifest' && entry.accepted === false,
      'manifest refused',
    );
    const installing = await event(
      started,
      (entry) => entry.event === 'state' && entry.status === 'installing',
      'installing',
      400_000,
    );
    // Task Scheduler must not restart the old daemon while the installer runs (T9b forces a
    // crash). The old daemon answers until the handoff stops it; an old answer after a silence
    // is a restart.
    const answers: string[] = [];
    let stopped = false;
    let restartedOld = false;
    const deadline = Date.now() + 70_000;
    while (Date.now() < deadline) {
      const value = await health(500);
      if (value) answers.push(`${Date.now() - installing.at}ms ${value.version}`);
      if (!value && !stopped) {
        stopped = true;
        // The installer's progress page, a few seconds after the old daemon stopped.
        void sleep(5000).then(() => screenshot('t9-installer.png'));
      }
      if (value && value.version !== '1.93.0' && stopped) restartedOld = true;
      if (value?.version === '1.93.0') break;
      await sleep(1000);
    }
    await screenshot('t9-screen.png');
    // The installer starts the app as the signed-in user, and the app its daemon.
    await waitForVersion('1.93.0', 600_000);
    const ready = Date.now();
    expect(stopped, `the old daemon never stopped: ${answers.join(', ')}`);
    expect(!restartedOld, `the old daemon restarted: ${answers.join(', ')}`);
    expect((await electronProcesses()).length > 0, 'the installer did not start the app');
    const serving = await servingBuild();
    expect(
      serving.current.commit === fakeCommit('1.93.0'),
      `serving ${JSON.stringify(serving.current)}`,
    );
    await mcp?.close();
    mcp = mcpClient(bun, forwarder);
    await mcp.initialize();
    await fixtureRead();
    return {
      confirmToUsableMs: ready - installing.at,
      restartedOldDaemon: restartedOld,
      healthDuringInstall: answers,
      updateOld: existsSync(`${install}.update-old`),
    };
  },
);
await mcp?.close();

await record(
  'T10',
  'The silent uninstaller removes the installation and keeps data and neighbours',
  async () => {
    await closeApps().catch(() => {});
    const canary = 'V:\\canary.txt';
    await writeFile(canary, 'fixture');
    const service = await exec(bun, [...flags, forwarder, 'service', 'uninstall']);
    // Whatever still runs from the install folder keeps its files, and its daemon the port.
    const afterService = { daemon: await health(1000), processes: await processesUnder(install) };
    const uninstall = await exec(join(install, 'Uninstall Pitchcrew.exe'), ['/S']);
    expect(uninstall.code === 0, `the uninstaller exited ${uninstall.code}`);
    await waitFor('uninstall', () => !existsSync(exe), 300_000);
    await waitFor('INSTDIR removed', () => !existsSync(install), 120_000).catch(() => {});
    expect(
      !existsSync(install),
      `installation left: ${existsSync(install) ? (await readdir(install)).join(', ') : ''}`,
    );
    expect(existsSync(canary), 'canary removed');
    expect(existsSync(data), 'data folder removed');
    return {
      installRemoved: !existsSync(install),
      left: existsSync(install) ? await readdir(install) : [],
      serviceUninstall: { code: service.code, stdout: service.stdout.slice(-2000) },
      afterService,
      afterUninstall: await processesUnder(install),
    };
  },
);

const legacy = join(spikeRoot, 'legacy', 'Pitchcrew-1.3.0-win-x64.exe');
await record(
  'T11',
  'First hop: 1.3.0 with its login task updates to A through the installer',
  async () => {
    if (!existsSync(legacy)) return skip('The 1.3.0 installer was not downloaded.');
    const setup = await exec(legacy, ['/S', `/D=${install}`]);
    expect(setup.code === 0, `1.3.0 installer exited ${setup.code}`);
    const legacyBun = join(resources, 'runtime', 'bun', 'bun.exe');
    const legacyCli = join(resources, 'runtime', 'packages', 'orchestrator', 'src', 'cli.ts');
    const service = await exec(legacyBun, [...flags, legacyCli, 'service', 'install']);
    expect(service.code === 0, `1.3.0 service install: ${service.stderr}`);
    await waitFor('1.3.0 daemon', async () => (await health())?.ready, 180_000);
    const legacyTask = await taskXml();
    await writeFile(join(evidence, 'task-1.3.0.xml'), legacyTask);
    // The 1.3.x handoff stops the task, then electron-updater starts the installer this way.
    await stopTask(legacyCli, legacyBun);
    expect(!existsSync(`${install}.update-old`), 'a resources sibling was left from before');
    let sawUpdateOld = false;
    let polling = true;
    const poll = (async () => {
      while (polling) {
        if (existsSync(`${install}.update-old`)) sawUpdateOld = true;
        await sleep(200);
      }
    })();
    // Task first: no app may start before the old task brings A up (the installer would).
    const ifeo = `HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\Pitchcrew.exe`;
    const reg = join(system32, 'reg.exe');
    const block = await exec(reg, [
      'add',
      ifeo,
      '/v',
      'Debugger',
      '/t',
      'REG_SZ',
      '/d',
      `${join(system32, 'cmd.exe')} /c rem`,
      '/f',
    ]);
    expect(block.code === 0, `app start not blocked: ${block.stderr}`);
    const started = Date.now();
    let installMs = 0;
    let taskReadyMs = 0;
    try {
      const update = await exec(setupA, ['--updated', '/S']);
      polling = false;
      await poll;
      installMs = Date.now() - started;
      expect(update.code === 0, `A installer exited ${update.code}`);
      expect(sawUpdateOld, 'resources were not renamed aside');
      expect(!(await electronProcesses()).length, 'an app started despite the block');
      await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
      await waitForVersion('1.90.0', 300_000);
      taskReadyMs = Date.now() - started;
      expect(!(await electronProcesses()).length, 'an app ran before the task was ready');
    } finally {
      polling = false;
      await exec(reg, ['delete', ifeo, '/f']);
    }
    expect((await taskXml()) === legacyTask, 'the 1.3.0 task XML changed');
    const relaunched = launch();
    await event(
      relaunched,
      (entry) => entry.event === 'usable' && entry.version === '1.90.0',
      'A usable',
    );
    // The started app removes the resources moved aside; closing it first would leave them to T12.
    await waitFor(
      'the started app to remove the moved-aside resources',
      () => !existsSync(`${install}.update-old`),
      180_000,
      1000,
    );
    const oldResourcesRemovedMs = Date.now() - relaunched;
    await closeApps();
    return { installMs, taskReadyMs, sawUpdateOld, oldResourcesRemovedMs };
  },
);

await record('T12', 'Installer failure paths keep the old app launchable', async () => {
  if (!existsSync(join(versions, '1.90.0'))) return skip('A is not installed (T11 did not run).');
  const outcomes: Record<string, unknown> = {};
  await closeApps().catch(() => {});
  await stopTask().catch(() => {});
  // With a sibling present setup never moves resources, so (b) would pass without its rename.
  const sibling = `${install}.update-old`;
  expect(!existsSync(sibling), 'a resources sibling was left from before (a)');
  // (a) A busy file under resources: the rename is refused.
  let release = await hold(join(versions, '1.90.0', 'runtime', 'build-info.json'));
  let answered = answerSetupDialogs(setupD);
  const a = await exec(setupD, ['--updated', '/S']);
  const dialogsA = await answered();
  await release();
  const afterA = launch();
  const usableA = await event(
    afterA,
    (entry) => entry.event === 'usable',
    'app after (a)',
    400_000,
  );
  outcomes.a = { exit: a.code, launched: usableA.version, dialogs: dialogsA };
  await closeApps();
  await stopTask().catch(() => {});
  // (b) The old uninstaller fails after the rename: the rename is restored.
  if (usableA.version === '1.90.0') {
    expect(
      !existsSync(sibling),
      `a resources sibling was left by (a): ${JSON.stringify(outcomes.a)}`,
    );
    release = await hold(join(install, 'ffmpeg.dll'));
    // The rename must be witnessed, so the restore below is the installer's, not a skipped move.
    let moved = false;
    let polling = true;
    const poll = (async () => {
      while (polling) {
        if (existsSync(sibling)) moved = true;
        await sleep(100);
      }
    })();
    answered = answerSetupDialogs(setupD);
    const b = await exec(setupD, ['--updated', '/S']);
    const dialogs = await answered();
    polling = false;
    await poll;
    await release();
    // Before A starts: a started app removes the sibling itself.
    const updateOld = existsSync(sibling);
    const resourcesBack = existsSync(join(resources, 'app.asar'));
    const afterB = launch();
    const usableB = await event(
      afterB,
      (entry) => entry.event === 'usable',
      'app after (b)',
      400_000,
    );
    outcomes.b = {
      exit: b.code,
      launched: usableB.version,
      moved,
      updateOld,
      resourcesBack,
      dialogs,
    };
    await closeApps();
    await stopTask().catch(() => {});
  } else outcomes.b = skip('(a) already installed D.');
  // (c) Extraction fails on a full volume; a reinstall recovers.
  const freeBytes = async () =>
    Number(await powershell("[IO.DriveInfo]::new('V').AvailableFreeSpace"));
  const fill = await exec(join(system32, 'fsutil.exe'), [
    'file',
    'createnew',
    'V:\\filler',
    String(Math.max((await freeBytes()) - 50 * 1024 * 1024, 0)),
  ]);
  const freeAfterFill = await freeBytes();
  const c = await exec(setupD, ['--updated', '/S']);
  const launchable = existsSync(exe);
  // A complete D: its payload's entry, its desktop main and the shared Chromium folder.
  const complete =
    existsSync(join(versions, '1.93.0', 'runtime', 'dist', 'cli.js')) &&
    existsSync(join(versions, '1.93.0', 'runtime', 'desktop', 'dist', 'main.mjs')) &&
    existsSync(join(resources, 'browsers'));
  await rm('V:\\filler', { force: true });
  const reinstall = await exec(setupD, ['/S', `/D=${install}`]);
  await exec(schtasks, ['/Run', '/TN', 'Pitchcrew']);
  const recovered = await waitForVersion('1.93.0', 300_000).then(
    () => true,
    () => false,
  );
  outcomes.c = {
    fillExit: fill.code,
    freeAfterFill,
    exit: c.code,
    complete,
    appExeLeft: launchable,
    reinstallExit: reinstall.code,
    recovered,
  };
  const b = outcomes.b as {
    exit?: number;
    launched?: string;
    updateOld?: boolean;
    resourcesBack?: boolean;
    moved?: boolean;
  };
  expect(a.code !== 0 && usableA.version === '1.90.0', `(a) ${JSON.stringify(outcomes.a)}`);
  // The installer itself put the resources back, before any app start could tidy up.
  expect(
    b.moved === true &&
      b.exit !== 0 &&
      b.launched === '1.90.0' &&
      b.updateOld === false &&
      b.resourcesBack === true,
    `(b) ${JSON.stringify(outcomes.b)}`,
  );
  // The first install must actually fail on the full volume, by its exit code or a missing payload.
  expect(
    fill.code === 0 &&
      freeAfterFill < 100 * 1024 * 1024 &&
      (c.code !== 0 || !complete) &&
      recovered &&
      reinstall.code === 0,
    `(c) ${JSON.stringify(outcomes.c)}`,
  );
  return outcomes;
});

log('spike finished', {
  passed: results.filter((result) => result.pass === true).map((result) => result.id),
  failed: results.filter((result) => result.pass === false).map((result) => result.id),
  skipped: results.filter((result) => result.pass === null).map((result) => result.id),
});
// Exit explicitly: a leftover child or handle otherwise keeps the step alive until the job times out.
// Every case is required: a skipped one fails the run too.
process.exit(results.every((result) => result.pass === true) ? 0 : 1);
