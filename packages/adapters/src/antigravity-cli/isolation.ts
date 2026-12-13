import type { ChatContext, RunContext, RuntimeHealth } from '@pitchcrew/core';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { asRecord } from '../activity/native-tools.ts';
import { compareRuntimeVersions } from '../maintenance/catalog.ts';
import { detectCli } from '../process.ts';
import { runtimeConnectionEnvironment } from '../process/runtime-connection.ts';

// Updates belong to the installer. An in-place update would invalidate T3 Code's active release.
export const cliEnv = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
const minimumVersion = '1.5.30';
export const applicationIsolationProblem = (version: string) =>
  (compareRuntimeVersions(version, minimumVersion) ?? -1) >= 0
    ? undefined
    : `Update Antigravity CLI to ${minimumVersion} or newer for isolated application work.`;

// In agy 1.5.30 omitting tools enables the native tool set. An explicit empty list leaves
// only this conversation's task control and the MCP servers in the fresh workspace.
// The stream's init.tools lists the whole registry, not the selected agent's effective tools.
const agent = `---
name: pitchcrew
description: Isolated Pitchcrew application run
tools: []
---
Use the supplied application context and return the requested structured result.
`;

const settingsProblem =
  'Pitchcrew can’t read ~/.gemini/antigravity-cli/settings.json for isolated work. Check file permissions and make sure it contains a JSON object no larger than 1 MiB. Then recheck Antigravity CLI in Settings.';

// The CLI uses the OS keyring by default. Respect an explicit Gemini API connection without
// importing any permissions, hooks, plugins, instructions or credentials into the new home.
const providerSettings = async () => {
  const path = join(homedir(), '.gemini', 'antigravity-cli', 'settings.json');
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > 1024 * 1024) return null;
    const settings = asRecord(JSON.parse(await readFile(path, 'utf8')));
    if (!settings) return null;
    return settings.modelProvider === 'gemini' ? { modelProvider: 'gemini' } : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    return null;
  }
};

export const detectAntigravity = async (command: string): Promise<RuntimeHealth> => {
  const health = await detectCli('antigravity-cli', command, undefined, cliEnv);
  if (!health.available || applicationIsolationProblem(health.version)) return health;
  if (await providerSettings()) return health;
  return {
    ...health,
    applicationSettingsProblem: settingsProblem,
    detail: `Installed. ${settingsProblem}`,
  };
};

const envValue = (env: NodeJS.ProcessEnv, name: string) =>
  process.platform === 'win32'
    ? Object.entries(env).findLast(([key]) => key.toUpperCase() === name.toUpperCase())?.[1]
    : env[name];

const isolatedEnvironment = async (home: string) => {
  const native = runtimeConnectionEnvironment();
  const env: NodeJS.ProcessEnv = {
    ...cliEnv,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
    XDG_STATE_HOME: home,
  };
  // ADC normally looks under the user's home. Point to its native file without copying it.
  if (
    envValue(native, 'AGY_ADC_AUTH') === 'true' &&
    !envValue(native, 'GOOGLE_APPLICATION_CREDENTIALS') &&
    !envValue(native, 'CLOUDSDK_CONFIG')
  ) {
    const config =
      process.platform === 'win32' ? envValue(native, 'APPDATA') : join(homedir(), '.config');
    if (config) {
      const adc = join(config, 'gcloud', 'application_default_credentials.json');
      // Leave other ADC sources available if there is no local gcloud sign-in.
      if (
        await stat(adc).then(
          (info) => info.isFile(),
          () => false,
        )
      )
        env.GOOGLE_APPLICATION_CREDENTIALS = adc;
    }
  }
  return env;
};

type Context = RunContext | ChatContext;
export const withApplicationSession = async (
  command: string,
  context: Context,
  launch: (context: Context, env: NodeJS.ProcessEnv, settings: object) => Promise<string>,
) => {
  // Neither the run folder (which can have AGENTS.md) nor the native CLI home is a workspace.
  // A structured-result retry also needs a new session, with no history from the first attempt.
  const root = await mkdtemp(join(tmpdir(), 'pitchcrew-agy-'));
  try {
    const home = join(root, 'home');
    const directory = join(root, 'workspace');
    await mkdir(home, { mode: 0o700 });
    const env = await isolatedEnvironment(home);
    const health = await detectCli('antigravity-cli', command, undefined, env);
    if (context.signal.aborted) throw new Error('Run cancelled.');
    if (!health.available) throw new Error('Could not verify the Antigravity CLI version.');
    const problem = applicationIsolationProblem(health.version);
    if (problem) throw new Error(problem);
    // Settings can change after detection. Never fall back to another account on a read error.
    const settings = await providerSettings();
    if (!settings) throw new Error(settingsProblem);
    const agents = join(directory, '.agents', 'agents');
    await mkdir(agents, { recursive: true, mode: 0o700 });
    await writeFile(join(agents, 'pitchcrew.md'), agent, { mode: 0o600, flag: 'wx' });
    if (context.purpose === 'source-extraction') {
      env.PITCHCREW_RUN_TOKEN = undefined;
      env.PITCHCREW_DAEMON_URL = undefined;
    }
    return await launch({ ...context, directory }, env, settings);
  } finally {
    await rm(root, { force: true, recursive: true, maxRetries: 3 }).catch(() => {});
  }
};
