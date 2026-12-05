/**
 * Helpers for the side-by-side update spike (`.github/workflows/sxs-spike.yml`). It runs only on a
 * disposable GitHub Windows runner: it installs builds, registers the login task and kills
 * processes there, so never run it on a developer machine.
 */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

export const spikeRoot = process.env.SXS_ROOT ?? 'C:\\sxs';
export const evidence = join(spikeRoot, 'evidence');
export const port = 4417;
export const feedPort = 47800;
export const feed = `http://127.0.0.1:${feedPort}`;
export const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
export const powershellPath = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const run = promisify(execFile);
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const log = (message: string, fields: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ at: new Date().toISOString(), message, ...fields });
  console.log(line);
  try {
    appendFileSync(join(evidence, 'driver.jsonl'), `${line}\n`);
  } catch {
    // Evidence folder not ready yet.
  }
};

export const powershell = async (script: string, env: NodeJS.ProcessEnv = {}) => {
  const { stdout } = await run(
    powershellPath,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 64 << 20, timeout: 600_000 },
  );
  return stdout.trim();
};

export const exec = async (file: string, args: string[], options: { cwd?: string } = {}) => {
  try {
    const { stdout, stderr } = await run(file, args, {
      ...options,
      windowsHide: true,
      maxBuffer: 64 << 20,
      timeout: 600_000,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof failure.code === 'number' ? failure.code : 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? String(error),
    };
  }
};

export interface Health {
  app?: string;
  version?: string;
  ready?: boolean;
  service?: boolean;
}

export const health = async (timeout = 1000): Promise<Health | null> => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(timeout),
    });
    const value = (await response.json()) as Health;
    return value.app === 'pitchcrew' ? { ...value, ready: value.ready !== false } : null;
  } catch {
    return null;
  }
};

/** Polls until `check` returns a value, or fails after `timeout` ms. */
export const waitFor = async <T>(
  what: string,
  check: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeout = 180_000,
  interval = 250,
): Promise<T> => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out after ${timeout} ms waiting for ${what}.`);
    await sleep(interval);
  }
};

export const waitForVersion = (version: string, timeout = 180_000) =>
  waitFor(
    `daemon ${version} ready`,
    async () => {
      const value = await health();
      return value?.ready && value.version === version ? value : null;
    },
    timeout,
  );

export const waitForNoDaemon = (timeout = 60_000) =>
  waitFor('no daemon', async () => !(await health(500)), timeout);

/** The build identity the daemon serves, through its UI session like the packaged runtime check. */
export const servingBuild = async () => {
  const url = `http://127.0.0.1:${port}`;
  const page = await fetch(`${url}/`);
  const html = await page.text();
  const headers = {
    cookie: page.headers.get('set-cookie')?.split(';')[0] ?? '',
    'x-pitchcrew-client': 'ui',
  };
  const updates = (await fetch(`${url}/api/app-updates`, { headers }).then((r) => r.json())) as {
    current?: { version?: string; commit?: string };
  };
  return { ui: html.includes('<div id="root"'), headers, current: updates.current ?? {} };
};

/** Lines of the app's timestamped update log (see packages/desktop/src/updates/e2e.ts). */
export interface UpdateEvent {
  at: number;
  event: string;
  pid: number;
  [key: string]: unknown;
}
export const readEvents = (file: string): UpdateEvent[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as UpdateEvent)
    : [];

export const waitForEvent = (
  file: string,
  match: (event: UpdateEvent) => boolean,
  what: string,
  timeout = 120_000,
) => waitFor(what, () => readEvents(file).find(match) ?? null, timeout, 250);

/** Kills one process tree by PID; the spike never stops processes by image name. */
export const killTree = (pid: number) =>
  exec(join(system32, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F']);

export const processesUnder = async (folder: string) =>
  JSON.parse(
    (await powershell(
      `@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:FOLDER, [StringComparison]::OrdinalIgnoreCase) } | Select-Object ProcessId, ExecutablePath, CommandLine) | ConvertTo-Json -Compress -Depth 3`,
      { FOLDER: folder },
    )) || '[]',
  ) as Array<{ ProcessId: number; ExecutablePath: string; CommandLine: string }> | object;

export const asList = <T>(value: T[] | T | object): T[] =>
  Array.isArray(value) ? value : value && Object.keys(value).length ? [value as T] : [];

export const taskXml = async () =>
  (await exec(join(system32, 'schtasks.exe'), ['/Query', '/TN', 'Pitchcrew', '/XML'])).stdout;

/** electron-builder's NSIS APP_GUID for `dev.pitchcrew.app` (see prepare-desktop-release.ts). */
export const uninstallKey = 'aa05cb8c-d94c-530b-8748-510a7bac66b0';

export const registrySnapshot = async () => ({
  uninstall: (
    await exec(join(system32, 'reg.exe'), [
      'query',
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${uninstallKey}`,
    ])
  ).stdout.trim(),
  machine: (
    await exec(join(system32, 'reg.exe'), [
      'query',
      `HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${uninstallKey}`,
    ])
  ).code,
});

export const displayVersion = async () =>
  (await registrySnapshot()).uninstall.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1] ?? null;

/** Every Pitchcrew shortcut with its target and AppUserModelID. */
export const shortcuts = async () =>
  JSON.parse(
    (await powershell(`
$shell = New-Object -ComObject WScript.Shell
$app = New-Object -ComObject Shell.Application
$places = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('CommonDesktopDirectory'))
$found = foreach ($place in $places) {
  if (!(Test-Path -LiteralPath $place)) { continue }
  Get-ChildItem -LiteralPath $place -Filter 'Pitchcrew*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    $link = $shell.CreateShortcut($_.FullName)
    $item = $app.Namespace($_.DirectoryName).ParseName($_.Name)
    [pscustomobject]@{ path = $_.FullName; target = $link.TargetPath; arguments = $link.Arguments; appUserModelId = [string]$item.ExtendedProperty('System.AppUserModel.ID') }
  }
}
@($found) | ConvertTo-Json -Compress`)) || '[]',
  ) as unknown;

/** Holds a file open without delete sharing, like a mapped native module, until released. */
export const hold = async (file: string) => {
  const child: ChildProcessWithoutNullStreams = spawn(
    powershellPath,
    [
      '-NoLogo',
      '-NoProfile',
      '-Command',
      "$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'Read'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()",
    ],
    { env: { ...process.env, HELD: file }, windowsHide: true },
  );
  await new Promise<void>((resolve, reject) => {
    child.stdout.once('data', () => resolve());
    child.once('exit', (code) => reject(new Error(`Could not hold ${file} (${code}).`)));
  });
  return async () => {
    child.stdin.end('\n');
    await new Promise((resolve) => child.once('exit', resolve));
  };
};

// A message box is a visible #32770 dialog owned by setup's main window (GW_OWNER = 4); closing
// it answers Cancel where there is one and OK otherwise. Prints each answered dialog's text.
const setupDialogScript = `Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SetupDialogs {
  delegate bool Proc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Proc proc, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint relation);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint GetDlgItemText(IntPtr window, int id, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static List<string> Close(uint[] pids) {
    var texts = new List<string>();
    EnumWindows((window, data) => {
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      var name = new StringBuilder(64);
      GetClassName(window, name, 64);
      if (Array.IndexOf(pids, pid) >= 0 && IsWindowVisible(window) && GetWindow(window, 4) != IntPtr.Zero && name.ToString() == "#32770") {
        var text = new StringBuilder(2048);
        GetDlgItemText(window, 0xFFFF, text, 2048);
        texts.Add(text.ToString().Replace("\\r", " ").Replace("\\n", " "));
        PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
    return texts;
  }
}
'@
$ids = [uint32[]]@(Get-Process -Name $env:SETUP_NAME -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if ($ids.Count) { [SetupDialogs]::Close($ids) }`;

/**
 * Answers setup's message boxes as a user who gives up would, until the returned function stops it
 * and lists their texts. Updates show setup's UI, so an unanswered dialog would otherwise wait on
 * this unattended runner until `exec` kills setup, skipping its own failure handling.
 */
export const answerSetupDialogs = (setup: string) => {
  const answered: string[] = [];
  let answering = true;
  // Encoded: the C# quotes would not survive Windows PowerShell's -Command parsing.
  const encoded = Buffer.from(setupDialogScript, 'utf16le').toString('base64');
  const loop = (async () => {
    while (answering) {
      const out = await run(
        powershellPath,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { env: { ...process.env, SETUP_NAME: basename(setup, '.exe') }, windowsHide: true },
      ).then(
        ({ stdout }) => stdout,
        () => '',
      );
      answered.push(...out.split(/\r?\n/).filter(Boolean));
      await sleep(1000);
    }
  })();
  return async () => {
    answering = false;
    await loop;
    return answered;
  };
};

/** A newline-delimited JSON-RPC client over a long-lived `mcp serve` process. */
export const mcpClient = (bun: string, forwarder: string) => {
  const child = spawn(bun, ['--no-env-file', '--no-install', forwarder, 'mcp', 'serve'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  const waiting = new Map<number, (value: Record<string, unknown>) => void>();
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    for (let index = buffer.indexOf('\n'); index !== -1; index = buffer.indexOf('\n')) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line) as { id?: number };
        if (typeof message.id === 'number') waiting.get(message.id)?.(message);
      } catch {
        // Not JSON-RPC.
      }
    }
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => log('mcp stderr', { chunk }));
  let id = 0;
  const request = (method: string, params: Record<string, unknown> = {}, timeout = 30_000) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const current = ++id;
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out.`)), timeout);
      waiting.set(current, (value) => {
        clearTimeout(timer);
        waiting.delete(current);
        resolve(value);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: current, method, params })}\n`);
    });
  return {
    pid: child.pid!,
    initialize: async () => {
      const result = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'sxs-spike', version: '1' },
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
      );
      return result;
    },
    call: (name: string, args: Record<string, unknown> = {}) =>
      request('tools/call', { name, arguments: args }),
    close: async () => {
      child.stdin.end();
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(5000)]);
      if (child.exitCode === null) await killTree(child.pid!);
    },
  };
};

/** The synthetic build commit of a derived spike release. */
export const fakeCommit = (version: string) =>
  createHash('sha1').update(`sxs-${version}`).digest('hex');
