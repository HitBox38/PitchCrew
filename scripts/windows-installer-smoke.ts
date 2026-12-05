import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import {
  access,
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  rmdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
const launch = async (path: string) => {
  await mkdir(dirname(path), { recursive: true });
  await link(process.execPath, path).catch(() => copyFile(process.execPath, path));
  const child = spawn(path, ['-e', 'setInterval(() => {}, 1000)'], {
    windowsHide: true,
    stdio: 'ignore',
  });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  return child;
};
/** Runs a compiled fixture silently and returns its exit code and recorded result. */
const run = async (path: string, extra: Record<string, string> = {}) => {
  await rm(result, { force: true });
  let code = 0;
  try {
    await execute(path, ['/S'], { env: { ...env, ...extra }, windowsHide: true, timeout: 60000 });
  } catch (error) {
    code = error instanceof Error && 'code' in error ? Number(error.code) : -1;
  }
  return { code, result: await readFile(result, 'utf8').catch(() => '') };
};
const check = async (path = installer, extra: Record<string, string> = {}) => {
  const outcome = await run(path, extra);
  if (outcome.code !== 0)
    throw new Error(`NSIS process check exited ${outcome.code}: ${outcome.result || 'none'}`);
  assert.equal(outcome.result, 'passed');
};
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
/** Holds a file open without delete sharing, as a busy program would. */
const hold = async (path: string) => {
  const child = spawn(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$f = [IO.File]::Open($env:PITCHCREW_TEST_HOLD, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); Start-Sleep 120",
    ],
    {
      env: { ...env, PITCHCREW_TEST_HOLD: path },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (data: Buffer) => {
      if (data.toString().includes('held')) resolve();
    });
    child.once('exit', () => reject(new Error('The file holder exited.')));
  });
  return child;
};
const stop = async (child: ChildProcess) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await exited;
};
const cleanup = async () => {
  await Promise.all(children.map(stop));
  if (
    dirname(directory) !== resolve(tmpdir()) ||
    !basename(directory).startsWith('pitchcrew-nsis-check-')
  )
    throw new Error('Unsafe NSIS fixture cleanup path.');
  // Remove the junction itself first, so cleanup never walks into its target.
  await rmdir(oldResources).catch(() => {});
  await rm(directory, { recursive: true, force: true });
};
/**
 * A fixture that includes the production macros. The installer variant runs one scenario per
 * launch; the uninstaller variant runs the uninstall cleanup. Neither shows a page: the fixture
 * records what customInit chose, then stays silent.
 */
const fixture = (uninstall: boolean, output: string) => `
Unicode true
!include LogicLib.nsh
!include MUI2.nsh
${uninstall ? '!define BUILD_UNINSTALLER' : ''}
!define APP_EXECUTABLE_FILENAME "Pitchcrew.exe"
!define INSTALL_REGISTRY_KEY "Software\\PitchcrewInstallerSmokeFixture"
Var fixtureUpdated
Var fixtureScenario
Var fixtureInit
Var hasPerMachineInstallation
Var isForceMachineInstall
Var isForceCurrentInstall
Var launchLink
!define isUpdated '$fixtureUpdated == "1"'
!macro fixtureWrite TEXT
  Push $R1
  Push $R2
  ReadEnvStr $R1 PITCHCREW_TEST_RESULT
  FileOpen $R2 $R1 a
  FileSeek $R2 0 END
  FileWrite $R2 "\${TEXT}"
  FileClose $R2
  Pop $R2
  Pop $R1
!macroend
# Records the launch instead of starting a program.
!macro fixtureExec OUT FILE VERB ARGS
  !insertmacro fixtureWrite "started \${ARGS};"
!macroend
!define StdUtils.ExecShellAsUser "!insertmacro fixtureExec"
!include "${resolve('packages/desktop/installer/installer.nsh')}"
Name "Pitchcrew installer check"
OutFile "${output}"
RequestExecutionLevel user
SilentInstall silent
LangString appRunning 1033 "Close Pitchcrew to continue."
LangString appClosing 1033 "Closing Pitchcrew."
LangString appCannotBeClosed 1033 "Pitchcrew cannot be closed."
LangString uninstallFailed 1033 "Uninstall failed."
${uninstall ? '' : '!insertmacro customFinishPage'}
!insertmacro MUI_LANGUAGE "English"
Function .onInit
  ReadEnvStr $INSTDIR PITCHCREW_TEST_INSTALL_DIRECTORY
  ReadEnvStr $fixtureUpdated PITCHCREW_TEST_UPDATED
  ReadEnvStr $fixtureScenario PITCHCREW_TEST_SCENARIO
  ReadEnvStr $hasPerMachineInstallation PITCHCREW_TEST_PER_MACHINE
  ${uninstall ? '' : '!insertmacro customInit'}
  \${If} \${Silent}
    StrCpy $fixtureInit "silent"
  \${Else}
    StrCpy $fixtureInit "normal"
  \${EndIf}
  SetSilent silent
FunctionEnd
${
  uninstall
    ? `Section
  !insertmacro customUnInstall
  !insertmacro fixtureWrite "passed"
  SetErrorLevel 0
SectionEnd`
    : `Function fixtureUninstallResult
  !insertmacro customUnInstallCheck
FunctionEnd
Function fixtureCheckAppRunning
  !insertmacro customCheckAppRunning
FunctionEnd
Section
  \${If} $fixtureScenario == "init"
    !insertmacro fixtureWrite "$fixtureInit"
  \${ElseIf} $fixtureScenario == "mode"
    StrCpy $isForceMachineInstall "0"
    StrCpy $isForceCurrentInstall "0"
    !insertmacro customInstallMode
    !insertmacro fixtureWrite "$isForceMachineInstall$isForceCurrentInstall"
  \${ElseIf} $fixtureScenario == "finish"
    Call pitchcrewFinishPre
    !insertmacro fixtureWrite "finish-page"
  \${ElseIf} $fixtureScenario == "restore"
    Call fixtureCheckAppRunning
    StrCpy $R0 "1"
    ClearErrors
    Call fixtureUninstallResult
    !insertmacro fixtureWrite "continued"
  \${Else}
    Call fixtureCheckAppRunning
    !insertmacro fixtureWrite "passed"
  \${EndIf}
  SetErrorLevel 0
SectionEnd`
}
`;

if (process.platform !== 'win32') throw new Error('This installer check requires Windows.');
const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder'));
// Reuse the exact pinned compiler already acquired by desktop:package.
const { getMakeNsisPath } = builderRequire('app-builder-lib/out/toolsets/windows.js');
const compiler = await getMakeNsisPath();
const execute = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-nsis-check-'));
const root = join(directory, "Tomer's אפליקציה");
const installer = join(root, 'Pitchcrew-0.1.0-win-x64.exe');
const uninstaller = join(directory, 'Uninstall Pitchcrew.exe');
const source = join(directory, 'check.nsi');
const uninstallSource = join(directory, 'uninstall.nsi');
const result = join(directory, 'result.txt');
const resources = join(root, 'resources');
const oldResources = `${root}.update-old`;
const children: ChildProcess[] = [];
const powershell = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  ...compiler.env,
  PITCHCREW_TEST_INSTALL_DIRECTORY: `${root}\\`,
  PITCHCREW_TEST_RESULT: result,
};
try {
  await mkdir(root, { recursive: true });
  const { stdout } = await execute(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); (New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:PITCHCREW_TEST_INSTALL_DIRECTORY).ShortPath`,
    ],
    { env, windowsHide: true, timeout: 30000 },
  );
  const shortPath = `${stdout.trim()}\\`;
  env.PITCHCREW_TEST_INSTALL_DIRECTORY = shortPath;
  // Exercise the production macros without installing files, writing registry keys or changing shortcuts.
  await writeFile(source, fixture(false, installer), 'utf8');
  await writeFile(uninstallSource, fixture(true, uninstaller), 'utf8');
  for (const script of [source, uninstallSource])
    await execute(compiler.path, ['-V2', '-INPUTCHARSET', 'UTF8', script], {
      env,
      windowsHide: true,
      timeout: 30000,
    });
  const sibling = await launch(join(`${root}-downloads`, 'Pitchcrew.exe'));
  await check();
  const app = await launch(join(root, 'Pitchcrew.exe'));
  const runtime = await launch(join(resources, 'runtime/node/node.exe'));
  const bun = await launch(join(resources, 'runtime/bun/bun.exe'));
  await check();
  assert.ok(app.exitCode !== null || app.signalCode !== null);
  assert.ok(runtime.exitCode !== null || runtime.signalCode !== null);
  assert.ok(bun.exitCode !== null || bun.signalCode !== null);
  assert.equal(sibling.exitCode, null);
  assert.equal(sibling.signalCode, null);
  env.PITCHCREW_TEST_INSTALL_DIRECTORY = `${root}\\`;
  // Remove the fixture's hard link before replacing it: other processes still map the runtime binary.
  await rm(join(root, 'Pitchcrew.exe'));
  await copyFile(installer, join(root, 'Pitchcrew.exe'));
  await check(join(root, 'Pitchcrew.exe'));
  console.log(
    'Windows installer process check passed: short paths recognized, downloads and siblings ignored, owned processes closed, installer PID excluded.',
  );

  // An update shows the installer's progress, keeps its scope and skips the Finish click.
  const updated = { PITCHCREW_TEST_UPDATED: '1' };
  assert.equal(
    (await run(installer, { PITCHCREW_TEST_SCENARIO: 'init', ...updated })).result,
    'normal',
  );
  assert.equal((await run(installer, { PITCHCREW_TEST_SCENARIO: 'init' })).result, 'silent');
  const mode = (extra: Record<string, string>) =>
    run(installer, { PITCHCREW_TEST_SCENARIO: 'mode', ...extra }).then((outcome) => outcome.result);
  assert.equal(await mode({ ...updated, PITCHCREW_TEST_PER_MACHINE: '1' }), '10');
  assert.equal(await mode({ ...updated, PITCHCREW_TEST_PER_MACHINE: '0' }), '01');
  assert.equal(await mode({ PITCHCREW_TEST_PER_MACHINE: '1' }), '00');
  const finished = await run(installer, { PITCHCREW_TEST_SCENARIO: 'finish', ...updated });
  assert.equal(finished.result, 'started --updated;');
  assert.notEqual(finished.code, 0);
  assert.equal((await run(installer, { PITCHCREW_TEST_SCENARIO: 'finish' })).result, 'finish-page');

  // The old resources leave the installation folder in one rename, named from the long path,
  // marked as the installer's own backup.
  const marker = '.pitchcrew-update-backup';
  await writeFile(join(resources, 'marker.txt'), 'old');
  env.PITCHCREW_TEST_INSTALL_DIRECTORY = shortPath;
  await check(installer, updated);
  assert.equal(await exists(resources), false);
  assert.equal(await readFile(join(oldResources, 'marker.txt'), 'utf8'), 'old');
  assert.equal(await exists(join(oldResources, marker)), true);
  // A second update leaves an existing sibling alone and removes in place, as before.
  await mkdir(resources);
  await check(installer, updated);
  assert.equal(await exists(resources), true);
  await rm(resources, { recursive: true });
  await rm(oldResources, { recursive: true });
  // Windows refuses the rename while a file inside is in use; the update continues in place.
  await mkdir(resources);
  await writeFile(join(resources, 'busy.txt'), 'busy');
  const holder = await hold(join(resources, 'busy.txt'));
  await check(installer, updated);
  await stop(holder);
  assert.equal(await exists(join(resources, 'busy.txt')), true);
  assert.equal(await exists(join(resources, marker)), false);
  assert.equal(await exists(oldResources), false);
  // A failed old uninstaller after the rename puts the old app back before quitting.
  const restored = await run(installer, { PITCHCREW_TEST_SCENARIO: 'restore', ...updated });
  assert.equal(restored.code, 2);
  assert.equal(restored.result, '');
  assert.equal(await readFile(join(resources, 'busy.txt'), 'utf8'), 'busy');
  assert.equal(await exists(join(resources, marker)), false);
  assert.equal(await exists(oldResources), false);
  // An earlier update stopped after its rename: the next one puts the app back first, so a failed
  // old uninstaller still leaves it launchable.
  await rm(resources, { recursive: true });
  await mkdir(oldResources);
  await writeFile(join(oldResources, 'app.asar'), 'old');
  await writeFile(join(oldResources, marker), '');
  const interrupted = await run(installer, { PITCHCREW_TEST_SCENARIO: 'restore', ...updated });
  assert.equal(interrupted.code, 2);
  assert.equal(await readFile(join(resources, 'app.asar'), 'utf8'), 'old');
  assert.equal(await exists(oldResources), false);
  // A sibling without the marker is not the installer's, even holding an app archive: it is never
  // moved into the installation, replaced or removed.
  await rm(resources, { recursive: true });
  await mkdir(join(oldResources, 'workspace'), { recursive: true });
  await writeFile(join(oldResources, 'app.asar'), 'another app');
  await writeFile(join(oldResources, 'workspace', 'pitchcrew.db'), 'board');
  await check(installer, updated);
  assert.equal(await exists(resources), false);
  assert.equal(await readFile(join(oldResources, 'workspace', 'pitchcrew.db'), 'utf8'), 'board');
  // Nor is a reparse point, even to a marked folder.
  await rename(oldResources, join(directory, 'foreign'));
  const marked = join(directory, 'marked');
  await mkdir(marked);
  await writeFile(join(marked, marker), '');
  await symlink(marked, oldResources, 'junction');
  await check(installer, updated);
  assert.equal(await exists(resources), false);
  assert.equal(await exists(join(marked, marker)), true);
  await rmdir(oldResources);
  await rename(join(directory, 'foreign'), oldResources);
  env.PITCHCREW_TEST_INSTALL_DIRECTORY = `${root}\\`;

  // A real uninstall removes the installer's leftover backup, never another folder there; an
  // update's uninstall and a reparse point keep it.
  await check(uninstaller);
  assert.equal(await readFile(join(oldResources, 'workspace', 'pitchcrew.db'), 'utf8'), 'board');
  await rm(oldResources, { recursive: true });
  await mkdir(oldResources);
  await writeFile(join(oldResources, marker), '');
  await check(uninstaller, updated);
  assert.equal(await exists(join(oldResources, marker)), true);
  await check(uninstaller);
  assert.equal(await exists(oldResources), false);
  const canary = join(directory, 'canary');
  await mkdir(canary);
  await writeFile(join(canary, marker), '');
  await writeFile(join(canary, 'keep.txt'), 'keep');
  await symlink(canary, oldResources, 'junction');
  await check(uninstaller);
  assert.equal(await exists(oldResources), true);
  assert.equal(await readFile(join(canary, 'keep.txt'), 'utf8'), 'keep');
  await rmdir(oldResources);
  console.log(
    'Windows installer update check passed: progress shown when updating, scope kept, Finish skipped only when updating, resources renamed and restored, busy files kept in place, reparse points left alone.',
  );
} finally {
  await cleanup();
}
