import { runtimeUsageLimit } from './usage-limit.ts';
import { watchRuntimeDeadline } from './deadline.ts';
import { RuntimeTimeoutError } from '@pitchcrew/core/run-limits';
import { watchRuntimeClose } from './termination.ts';
import type { ChatContext, RunContext, RunResult } from '@pitchcrew/core';
import { chatResultSchema } from '@pitchcrew/core';
import { spawn } from 'node:child_process';
import { chatEventStream } from '../streaming.ts';
import { environmentSecrets, runtimeDirectory } from '../activity/native-tools.ts';
import { runtimeEnvironment } from './environment.ts';
import { chatPromptFor } from './prompts.ts';
import { cleanResult, runWorkflowWithRetry } from './results.ts';
import { runtimeCommand } from './executable.ts';
import { terminalRedactor } from './sign-in-terminal-redaction.ts';
import { redactRuntimeConnectionSecrets } from './runtime-connection.ts';
import { runtimeOutput, runtimeOutputLimitMessage } from './runtime-output.ts';

export { terminateCli } from './termination.ts';

export const chatCli = async (
  command: string,
  args: string[],
  context: ChatContext,
  extract: (event: Record<string, unknown>) => string | null,
  failure?: (event: Record<string, unknown>) => string | null,
) => {
  const text = await runCliText(
    command,
    args,
    context,
    chatPromptFor(context),
    extract,
    {},
    failure,
  );
  return chatResultSchema.parse(JSON.parse(cleanResult(text)));
};
export const runCli = async (
  command: string,
  args: string[],
  context: RunContext,
  prompt: string,
  extract: (event: Record<string, unknown>) => string | null,
  env: Record<string, string | undefined> = {},
  failure?: (event: Record<string, unknown>) => string | null,
): Promise<RunResult> => {
  return runWorkflowWithRetry(context, prompt, (attempt) =>
    runCliText(command, args, context, attempt, extract, env, failure),
  );
};
export const runCliText = async (
  command: string,
  args: string[],
  context: RunContext | ChatContext,
  prompt: string,
  extract: (event: Record<string, unknown>) => string | null,
  env: Record<string, string | undefined> = {},
  /** A runtime that reports a failed turn as a stream event (not on stderr) names it here. */
  failure?: (event: Record<string, unknown>) => string | null,
): Promise<string> => {
  if (context.signal.aborted) throw new Error('Run cancelled.');
  const environment = runtimeEnvironment(context, env);
  // Tool steps drop the exact secrets this runtime receives, including the run token.
  const stream = chatEventStream(context, environmentSecrets(environment));
  return new Promise((resolve, reject) => {
    const invocation = runtimeCommand(command, args);
    const redactStderr = terminalRedactor(environment);
    const child = spawn(invocation.file, invocation.args, {
      cwd: runtimeDirectory(context),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: environment,
    });
    let result = '',
      error = '',
      reported = '';
    const output = runtimeOutput((event) => {
      stream.event(event);
      const reason = failure?.(event);
      if (reason != null) reported = redactRuntimeConnectionSecrets(reason).slice(0, 1000);
      const text = extract(event);
      if (text) {
        result = text;
        stream.replace(text);
      }
    }, context.onOutputNearLimit);
    let timedOut = false;
    let outputExceeded = false;
    let settled = false;
    const shutdown = watchRuntimeClose(child, (code, signal) => finish(code, signal));
    const stop = shutdown.stop;
    let clearDeadline: () => void;
    context.signal.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled || timedOut || outputExceeded || context.signal.aborted) return;
      if (!output.write(chunk)) {
        outputExceeded = true;
        stop();
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      error = (error + redactStderr(chunk.toString())).slice(-3000);
    });
    child.on('error', (err) => {
      if (settled || timedOut || outputExceeded || context.signal.aborted) return;
      settled = true;
      shutdown.clear();
      clearDeadline();
      context.signal.removeEventListener('abort', stop);
      err.message = redactRuntimeConnectionSecrets(err.message);
      if (err.stack) err.stack = redactRuntimeConnectionSecrets(err.stack);
      reject(err);
    });
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      // A last event without a trailing newline still counts, including a reported failure.
      if (!timedOut && !outputExceeded && !context.signal.aborted) output.finish();
      error = (error + redactStderr('', true)).slice(-3000);
      stream.finish();
      clearDeadline();
      context.signal.removeEventListener('abort', stop);
      if (context.signal.aborted) {
        reject(new Error('Run cancelled.'));
        return;
      }
      if (timedOut) {
        reject(new RuntimeTimeoutError());
        return;
      }
      if (code !== 0 || reported || outputExceeded) {
        if (!outputExceeded) {
          const reportedLimit = runtimeUsageLimit(context.role.runtime, reported);
          const limit = reportedLimit?.limit.resetAt
            ? reportedLimit
            : (runtimeUsageLimit(context.role.runtime, error.trim()) ?? reportedLimit);
          if (limit) {
            reject(limit);
            return;
          }
        }
        reject(
          // The runtime's own reported reason comes first; bare exit codes explain nothing.
          Object.assign(
            new Error(
              outputExceeded
                ? runtimeOutputLimitMessage
                : [reported, error.trim()].filter(Boolean).join('\n') ||
                    `Runtime exited with code ${code}.`,
            ),
            {
              code: 'PITCHCREW_RUNTIME_EXIT',
              exitCode: code,
              signal,
            },
          ),
        );
        return;
      }
      resolve(result);
    };
    child.stdin.on('error', () => {
      /* Process startup errors are handled above. */
    });
    clearDeadline = watchRuntimeDeadline(context, () => {
      if (outputExceeded || child.exitCode !== null || child.signalCode !== null) return;
      timedOut = true;
      stop();
    });
    if (timedOut) return;
    child.stdin.end(prompt);
    context.onMessage('Agent started. Preparing a reply…');
    context.onPhase?.('Starting runtime…');
  });
};
