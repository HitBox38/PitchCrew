import type { ChatContext, RunContext, RuntimeAdapter } from '@pitchcrew/core';
import { runtimeTimeLimit } from '@pitchcrew/core/run-limits';
import { chatCli, detectCli, promptFor, runCli } from '../process.ts';
import { codexModelArgs, readCodexModels } from './models.ts';

const argsFor = (context: RunContext | ChatContext) => {
  const args = [
    'exec',
    '--json',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--disable',
    'shell_tool',
    '--disable',
    'unified_exec',
    '-c',
    'web_search="disabled"',
    '-c',
    'features.apps=false',
    '-c',
    'features.hooks=false',
    '-c',
    `mcp_servers.pitchcrew.command=${JSON.stringify(context.mcp.command)}`,
    '-c',
    `mcp_servers.pitchcrew.args=${JSON.stringify(context.mcp.args)}`,
    '-c',
    'mcp_servers.pitchcrew.env_vars=["PITCHCREW_RUN_TOKEN","PITCHCREW_DAEMON_URL"]',
    // Pitchcrew enforces capabilities and exact-action approvals in its gateway.
    // Codex exec cannot answer an additional native MCP approval prompt.
    '-c',
    'mcp_servers.pitchcrew.default_tools_approval_mode="approve"',
    '-c',
    'mcp_servers.pitchcrew.required=true',
  ];
  if (context.role.model) args.push('--model', context.role.model);
  if (context.role.reasoning)
    args.splice(
      args.length,
      0,
      '-c',
      `model_reasoning_effort=${JSON.stringify(context.role.reasoning)}`,
    );
  if (!context.purpose && 'session' in context && context.session) {
    if (context.session.id) args.push('resume', context.session.id);
  } else args.push('--ephemeral');
  args.push('-');
  return args;
};
const extract = (event: Record<string, unknown>): string | null => {
  const item = event.item as { type?: string; text?: string } | undefined;
  if (event.type === 'item.completed' && item?.type === 'agent_message' && item.text)
    return item.text;
  return null;
};

const failure = (event: Record<string, unknown>): string | null => {
  if (event.type === 'turn.completed') return '';
  if (event.type !== 'turn.failed' && event.type !== 'error') return null;
  const error = event.error as
    | { message?: unknown; code?: unknown; resets_at?: unknown; reset_at?: unknown }
    | undefined;
  const reset = error?.resets_at ?? error?.reset_at ?? event.resets_at;
  return (
    [
      error?.code,
      error?.message,
      event.message,
      typeof reset === 'number' ? `resets ${reset}` : null,
    ]
      .filter((value) => typeof value === 'string')
      .join(': ') || 'Codex reported a failed turn.'
  );
};

const pitchcrewHandshakeTimeout =
  /^Fatal error: Failed to initialize session: required MCP servers failed to initialize: pitchcrew: timed out handshaking with MCP server after \d+(?:\.\d+)?s: deadline has elapsed \(code -32603\)$/m;

const withMcpStartupRetry = async <Context extends RunContext | ChatContext, Result>(
  context: Context,
  launch: (
    context: Context,
    extract: (event: Record<string, unknown>) => string | null,
  ) => Promise<Result>,
  read = extract,
): Promise<Result> => {
  const deadline = context.deadline ?? { expiresAt: Date.now() + runtimeTimeLimit };
  const attemptContext = { ...context, deadline };
  let sawEvent = false;
  try {
    return await launch(attemptContext, (event) => {
      sawEvent = true;
      return read(event);
    });
  } catch (error) {
    // Only the native pre-session fatal exit is safe to retry. A turn that ran could have acted.
    if (
      sawEvent ||
      context.signal.aborted ||
      Date.now() >= deadline.expiresAt ||
      !(error instanceof Error) ||
      !('code' in error) ||
      error.code !== 'PITCHCREW_RUNTIME_EXIT' ||
      !('signal' in error) ||
      error.signal !== null ||
      !pitchcrewHandshakeTimeout.test(error.message)
    )
      throw error;
    let retryStarted = false;
    let skippedInitialPhase = false;
    return launch(
      {
        ...attemptContext,
        onMessage: (message) => {
          const status = retryStarted ? message : 'Pitchcrew MCP startup timed out. Retrying once.';
          retryStarted = true;
          context.onMessage(status);
        },
        onPhase: (phase) => {
          if (!skippedInitialPhase && phase === 'Starting runtime…') {
            skippedInitialPhase = true;
            return;
          }
          context.onPhase?.(phase);
        },
      },
      read,
    );
  }
};

export const codex: RuntimeAdapter = {
  applicationIsolation: true,
  customReasoning: true,
  reviewSubagents: { maxConcurrent: 4 },
  id: 'codex',
  sessionSupport: 'resume',
  // https://learn.chatgpt.com/docs/models
  models: [
    {
      value: 'gpt-6.2-sol',
      label: 'GPT-6.2 Sol',
      reasoning: { levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
    },
    {
      value: 'gpt-6.2-astra',
      label: 'GPT-6.2 Astra',
      reasoning: { levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
    },
    {
      value: 'gpt-6.1-terra',
      label: 'GPT-6.1 Terra',
      reasoning: { levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
    },
    {
      value: 'gpt-6.1-sol',
      label: 'GPT-6.1 Sol',
      reasoning: { levels: ['low', 'medium', 'high'] },
    },
    {
      value: 'gpt-6-astra',
      label: 'GPT-6 Astra',
      reasoning: { levels: ['low', 'medium', 'high'] },
    },
    { value: 'gpt-6-sol', label: 'GPT-6 Sol', reasoning: { levels: ['low', 'medium', 'high'] } },
    { value: 'gpt-6-luna', label: 'GPT-6 Luna', reasoning: { levels: ['low', 'medium', 'high'] } },
    {
      value: 'gpt-5.6-sol',
      label: 'GPT-5.6 Sol',
      reasoning: { levels: ['low', 'medium', 'high'] },
    },
    {
      value: 'gpt-5.6-terra',
      label: 'GPT-5.6 Terra',
      reasoning: { levels: ['low', 'medium', 'high'] },
    },
    {
      value: 'gpt-5.6-luna',
      label: 'GPT-5.6 Luna',
      reasoning: { levels: ['low', 'medium', 'high'] },
    },
  ],
  detect: () => detectCli('codex', 'codex'),
  listModels: (signal) => readCodexModels('codex', codexModelArgs, signal),
  run: (context) =>
    withMcpStartupRetry(context, (attempt, read) =>
      runCli('codex', argsFor(attempt), attempt, promptFor(attempt), read, {}, failure),
    ),
  chat: (context) =>
    withMcpStartupRetry(
      context,
      (attempt, read) => chatCli('codex', argsFor(attempt), attempt, read, failure),
      (event) => {
        if (
          !context.purpose &&
          event.type === 'thread.started' &&
          typeof event.thread_id === 'string'
        )
          context.onSession?.(event.thread_id);
        return extract(event);
      },
    ),
};
