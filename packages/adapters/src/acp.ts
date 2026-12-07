import type { ChatContext, RunContext } from '@pitchcrew/core';
import { spawn } from 'node:child_process';
import { runtimeEnvironment } from './process/environment.ts';
import { watchRuntimeDeadline } from './process/deadline.ts';
import { RuntimeTimeoutError } from '@pitchcrew/core/run-limits';
import { watchRuntimeClose } from './process/termination.ts';
import { activityStream, showsActivity } from './activity/index.ts';
import { acpTools } from './activity/acp-tools.ts';
import { environmentSecrets } from './activity/native-tools.ts';
import { partialReply, replyPreview } from './streaming.ts';
import { runtimeCommand } from './process/executable.ts';
import { terminalRedactor } from './process/sign-in-terminal-redaction.ts';
import { redactRuntimeConnectionSecrets } from './process/runtime-connection.ts';

// A single ACP session and prompt; the native runtime owns the agent loop.
export const runAcpText = async (
  command: string,
  args: string[],
  context: RunContext | ChatContext,
  prompt: string,
  env: Record<string, string> = {},
): Promise<string> => {
  if (context.signal.aborted) throw new Error('Run cancelled.');
  const preview = replyPreview(context);
  const environment = runtimeEnvironment(context, env);
  const activity = activityStream(context, environmentSecrets(environment));
  const tools =
    showsActivity(context) || context.onToolFailure
      ? acpTools({ cwd: context.directory })
      : undefined;
  return new Promise((resolve, reject) => {
    const invocation = runtimeCommand(command, args);
    const redactStderr = terminalRedactor(environment);
    const child = spawn(invocation.file, invocation.args, {
      cwd: context.directory,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: environment,
    });
    let buffer = '',
      stderr = '',
      assistant = '',
      sessionId = '';
    let bytes = 0,
      settled = false,
      expectedId = 1;
    let completed: string | undefined;
    let failure: Error | undefined;
    const send = (message: Record<string, unknown>) => {
      if (!settled && !child.stdin.destroyed)
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    };
    const shutdown = watchRuntimeClose(child, (code, signal) => finish(code, signal));
    const stop = (error?: Error, result?: string) => {
      if (settled || failure || completed) return;
      failure = error;
      completed = result;
      shutdown.stop();
    };
    const abort = () => {
      if (sessionId) send({ method: 'session/cancel', params: { sessionId } });
      stop(new Error('Run cancelled.'));
    };
    let clearDeadline: () => void;
    context.signal.addEventListener('abort', abort, { once: true });
    const receive = (event: Record<string, unknown>) => {
      if (failure || completed || event.jsonrpc !== '2.0') return;
      if (typeof event.method === 'string') {
        if (event.id !== undefined) {
          // Never grant additional capabilities, including permission to execute native tools.
          if (event.method === 'session/request_permission') {
            send({ id: event.id, result: { outcome: { outcome: 'cancelled' } } });
          } else {
            send({
              id: event.id,
              error: {
                code: -32601,
                message: 'Pitchcrew does not provide this client capability.',
              },
            });
          }
          return;
        }
        if (event.method !== 'session/update' && event.method !== 'session/notification') return;
        const params = event.params as
          | {
              sessionId?: string;
              update?: { sessionUpdate?: string; content?: { type?: string; text?: string } };
            }
          | undefined;
        if (!sessionId || params?.sessionId !== sessionId) return;
        const update = params.update;
        if (tools && update)
          try {
            for (const call of tools(update)) activity.tool(call);
          } catch {
            /* A tool parser must never change the reply or the run's result. */
          }
        if (update?.sessionUpdate === 'agent_thought_chunk') activity.thinking();
        if (update?.sessionUpdate === 'tool_call') {
          activity.boundary();
          assistant = '';
          preview('');
        }
        if (
          update?.sessionUpdate === 'agent_message_chunk' &&
          update.content?.type === 'text' &&
          typeof update.content.text === 'string'
        ) {
          assistant += update.content.text;
          activity.text(assistant);
          preview(assistant);
          if (/^\s*[[{`]/.test(assistant) && !partialReply(assistant))
            context.onPhase?.('Writing response…');
        }
        return;
      }
      if (event.id !== expectedId) return;
      if (event.error) {
        const error = event.error as { message?: string };
        stop(
          new Error(
            typeof error.message === 'string'
              ? redactRuntimeConnectionSecrets(error.message)
              : 'ACP runtime request failed.',
          ),
        );
        return;
      }
      const result = event.result as Record<string, unknown> | undefined;
      if (event.id === 1) {
        if (result?.protocolVersion !== 1) {
          stop(new Error('The runtime does not support ACP protocol version 1.'));
          return;
        }
        expectedId = 2;
        context.onPhase?.('Starting session…');
        send({ id: 2, method: 'session/new', params: { cwd: context.directory, mcpServers: [] } });
      } else if (event.id === 2) {
        if (typeof result?.sessionId !== 'string' || !result.sessionId) {
          stop(new Error('The runtime did not create an ACP session.'));
          return;
        }
        sessionId = result.sessionId;
        expectedId = 3;
        context.onPhase?.('Waiting for response…');
        send({
          id: 3,
          method: 'session/prompt',
          params: { sessionId, prompt: [{ type: 'text', text: prompt }] },
        });
      } else {
        if (result?.stopReason !== 'end_turn') {
          stop(
            new Error(
              redactRuntimeConnectionSecrets(
                `The runtime did not complete its turn (${String(result?.stopReason ?? 'missing stop reason')}).`,
              ),
            ),
          );
          return;
        }
        if (!assistant) stop(new Error('The runtime returned no assistant answer.'));
        else stop(undefined, assistant);
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled || failure || completed) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > 32_000_000) {
        stop(new Error('Runtime output exceeded its limit.'));
        return;
      }
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          receive(JSON.parse(line) as Record<string, unknown>);
        } catch {
          /* Ignore non-JSON startup lines. */
        }
      }
      if (Buffer.byteLength(buffer) > 4_000_000)
        stop(new Error('Runtime output exceeded its limit.'));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + redactStderr(chunk)).slice(-3000);
    });
    child.stdin.on('error', () => {
      /* Startup and premature exits are handled below. */
    });
    child.on('error', (error) => {
      if (settled || failure || completed) return;
      settled = true;
      shutdown.clear();
      clearDeadline();
      context.signal.removeEventListener('abort', abort);
      error.message = redactRuntimeConnectionSecrets(error.message);
      if (error.stack) error.stack = redactRuntimeConnectionSecrets(error.stack);
      reject(error);
    });
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      stderr = (stderr + redactStderr('', true)).slice(-3000);
      activity.boundary();
      if (!failure && !completed && buffer.trim()) {
        try {
          receive(JSON.parse(buffer) as Record<string, unknown>);
        } catch {
          /* No final complete JSON event. */
        }
      }
      settled = true;
      clearDeadline();
      context.signal.removeEventListener('abort', abort);
      if (context.signal.aborted) reject(new Error('Run cancelled.'));
      else if (failure) reject(failure);
      else if (completed) resolve(completed);
      else
        reject(
          Object.assign(
            new Error(stderr.trim() || 'The runtime exited before completing its ACP turn.'),
            { code: 'PITCHCREW_RUNTIME_EXIT', exitCode: code, signal },
          ),
        );
    };
    clearDeadline = watchRuntimeDeadline(context, () => {
      if (child.exitCode === null && child.signalCode === null) stop(new RuntimeTimeoutError());
    });
    if (failure) return;
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'pitchcrew', version: '0.1.0' },
      },
    });
    context.onMessage('Agent started. Preparing a reply…');
    context.onPhase?.('Starting runtime…');
  });
};
