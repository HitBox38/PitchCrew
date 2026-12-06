import type { RuntimeHealth, RuntimeId } from '@pitchcrew/core';
import { execFile } from 'node:child_process';
import { cliEnvironment } from './environment.ts';
import { runtimeCommand } from './executable.ts';
import { terminateCli } from './termination.ts';
export const requireCliVersion = (
  health: RuntimeHealth,
  minimum: readonly number[],
  command: string,
): RuntimeHealth => {
  if (!health.available) return health;
  const match = health.version.match(/(?:^|[^\d])(\d+)\.(\d+)\.(\d+)\b/);
  const version = match?.slice(1).map(Number);
  const difference = version?.map((part, i) => part - minimum[i]).find((part) => part !== 0);
  if (version && (difference === undefined || difference > 0)) return health;
  return {
    ...health,
    available: false,
    detail: `${command} ${minimum.join('.')} or newer is required for scoped MCP runs. Upgrade ${command} and retry.`,
  };
};
export const detectCli = async (
  id: RuntimeId,
  command: string,
  normalizeVersion?: (stdout: string) => string,
  env?: NodeJS.ProcessEnv,
): Promise<RuntimeHealth> => {
  try {
    const stdout = await version(command, env);
    if (stdout === undefined)
      return {
        id,
        available: false,
        version: '',
        detail: `Install ${command} and configure its native authentication to connect.`,
        timedOut: true,
      };
    return {
      id,
      available: true,
      version: (normalizeVersion ? normalizeVersion(stdout) : stdout).trim().slice(0, 100),
      detail: 'Installed. Authentication is managed by the CLI.',
    };
  } catch {
    // A failed start, a nonzero exit or a maxBuffer overflow is not a timeout.
    return {
      id,
      available: false,
      version: '',
      detail: `Install ${command} and configure its native authentication to connect.`,
    };
  }
};

/**
 * The version output, or undefined at the deadline. The deadline settles the check and kills the
 * process outright, since a process that ignores SIGTERM would otherwise hold every queue.
 */
const version = (command: string, env?: NodeJS.ProcessEnv) =>
  new Promise<string | undefined>((done, fail) => {
    const invocation = runtimeCommand(command, ['--version']);
    const child = execFile(
      invocation.file,
      invocation.args,
      { env: cliEnvironment(env), windowsHide: true },
      (error, stdout) => {
        clearTimeout(deadline);
        if (error) fail(error);
        else done(stdout);
      },
    );
    const deadline = setTimeout(() => {
      done(undefined);
      if (process.platform === 'win32') terminateCli(child);
      else child.kill('SIGKILL');
      // A descendant that inherited the pipes must not keep them open.
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, 5000);
  });
