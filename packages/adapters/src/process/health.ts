import type { RuntimeHealth, RuntimeId } from '@pitchcrew/core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cliEnvironment } from './environment.ts';
import { runtimeCommand } from './executable.ts';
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
): Promise<RuntimeHealth> => {
  try {
    const { stdout } = await exec(command, ['--version'], {
      env: cliEnvironment(),
      timeout: 5000,
      windowsHide: true,
    });
    return {
      id,
      available: true,
      version: (normalizeVersion ? normalizeVersion(stdout) : stdout).trim().slice(0, 100),
      detail: 'Installed. Authentication is managed by the CLI.',
    };
  } catch (error) {
    // Only our own timeout kills with SIGTERM; a maxBuffer overflow or a failed start does not.
    const { killed, signal } = error as { killed?: boolean; signal?: string };
    return {
      id,
      available: false,
      version: '',
      detail: `Install ${command} and configure its native authentication to connect.`,
      ...(killed === true && signal === 'SIGTERM' && { timedOut: true }),
    };
  }
};

const execFileAsync = promisify(execFile);
const exec: typeof execFileAsync = ((command: string, args: string[], options: object) => {
  const invocation = runtimeCommand(command, args);
  return execFileAsync(invocation.file, invocation.args, options);
}) as typeof execFileAsync;
