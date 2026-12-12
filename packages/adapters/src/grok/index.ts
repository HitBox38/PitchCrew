import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, parse } from 'node:path';
import { modelDiscoveryTimeout, modelListCommand, parseGrokModels } from '../model-discovery.ts';
import {
  detectCli,
  requireCliVersion,
  runCliText,
  runtimeTimeLimit,
  withChat,
} from '../process.ts';
import type { RunContext } from '@pitchcrew/core';
import { RuntimeTimeoutError } from '@pitchcrew/core/run-limits';
import { withWorkspaceGrokCredentials } from '../process/auth-credentials.ts';
import { watchRuntimeDeadline } from '../process/deadline.ts';

const grokEnvironment = (home?: string, authPath?: string): Record<string, string | undefined> => ({
  GROK_HOME: home,
  // Only the validated workspace sign-in; an ambient path must never select another account.
  GROK_AUTH_PATH: authPath,
  GROK_AUTH: undefined,
  GROK_CONFIG: undefined,
  GROK_CONFIG_PATH: undefined,
  GROK_AGENT: undefined,
  GROK_DISABLE_AUTOUPDATER: '1',
  GROK_MEMORY: '0',
  GROK_SUBAGENTS: '0',
  ...Object.fromEntries(
    ['CLAUDE', 'CURSOR'].flatMap((vendor) =>
      ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS'].map((feature) => [
        `GROK_${vendor}_${feature}_ENABLED`,
        '0',
      ]),
    ),
  ),
});

const writeConfiguration = async (home: string, directory: string, mcp?: RunContext['mcp']) => {
  await mkdir(home, { recursive: true, mode: 0o700 });
  // Only generated scoped configuration is present, never the login home's configuration.
  await writeFile(
    join(home, 'config.toml'),
    [
      '[claude_compat]',
      'imported = true',
      '[skills]',
      `ignore = ${JSON.stringify([...new Set([parse(homedir()).root, parse(directory).root, parse(home).root])])}`,
      '[cli]',
      'auto_update = false',
      '[telemetry]',
      'trace_upload = false',
      '[session]',
      'load_envrc = false',
      '[memory]',
      'enabled = false',
      '[subagents]',
      'enabled = false',
      ...(mcp
        ? [
            '[mcp_servers.pitchcrew]',
            `command = ${JSON.stringify(mcp.command)}`,
            `args = ${JSON.stringify(mcp.args)}`,
            // Grok inherits the workspace sign-in path and passes its environment to stdio servers.
            ...Object.entries({ ...mcp.env, GROK_AUTH_PATH: '' }).map(
              ([key, value]) => `env.${JSON.stringify(key)} = ${JSON.stringify(value)}`,
            ),
          ]
        : []),
    ].join('\n') + '\n',
    { mode: 0o600 },
  );
};

export const grok = withChat({
  id: 'grok',
  customReasoning: true,
  // https://docs.x.ai/build/settings
  models: [
    { value: 'grok-4.7', label: 'Grok 4.7' },
    { value: 'grok-4.7-build-fast', label: 'Grok 4.7 Build Fast' },
    { value: 'grok-4.6', label: 'Grok 4.6' },
    { value: 'grok-4.5', label: 'Grok 4.5' },
    { value: 'grok-build', label: 'Grok Build' },
  ],
  detect: async () => requireCliVersion(await detectCli('grok', 'grok'), [1, 0, 45], 'grok'),
  listModels: async (signal) => {
    const boundedSignal = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(modelDiscoveryTimeout),
    ]);
    return withWorkspaceGrokCredentials(undefined, boundedSignal, async (home, authPath) => {
      if (home) await writeConfiguration(home, home);
      return parseGrokModels(
        await modelListCommand(
          'grok',
          ['--no-auto-update', 'models'],
          boundedSignal,
          grokEnvironment(home, authPath),
        ),
      );
    });
  },
  launch: async (context, prompt) => {
    if (context.signal.aborted) throw new Error('Run cancelled.');
    const deadlineController = new AbortController();
    let timedOut = false;
    const expire = () => {
      timedOut = true;
      deadlineController.abort();
    };
    // A caller's deadline also caps setup and any wait for a sign-in change; otherwise the ordinary
    // limit starts with the prompt (runCliText watches it) and is written back so the workflow
    // retry check sees it.
    const stopDeadline = context.deadline ? watchRuntimeDeadline(context, expire) : () => {};
    const signal = AbortSignal.any([context.signal, deadlineController.signal]);
    try {
      return await withWorkspaceGrokCredentials(
        join(context.directory, 'grok-home'),
        signal,
        async (selectedHome, authPath) => {
          const grokHome = selectedHome!;
          const promptPath = join(context.directory, 'grok-prompt.txt');
          await writeFile(promptPath, prompt, { mode: 0o600 });
          await writeConfiguration(grokHome, context.directory, context.mcp);
          // Local Grok exposes MCP through these two helpers; clamp every other built-in/hosted tool.
          const args = [
            '--no-auto-update',
            '--prompt-file',
            promptPath,
            '--verbatim',
            '--output-format',
            'streaming-json',
            '--tools',
            'GrokBuild:search_tool,GrokBuild:use_tool',
            '--allow',
            'MCPTool(pitchcrew__*)',
            '--deny',
            'Read(**)',
            '--permission-mode',
            'dontAsk',
            '--no-subagents',
            '--no-plan',
            '--no-memory',
            '--disable-web-search',
          ];
          if (context.role.model) args.push('--model', context.role.model);
          if (context.role.reasoning) args.push('--reasoning-effort', context.role.reasoning);
          let assistant = '',
            failed = false;
          context.deadline ??= { expiresAt: Date.now() + runtimeTimeLimit };
          return runCliText(
            'grok',
            args,
            { ...context, signal },
            '',
            (event) => {
              if (event.type === 'tool_call') assistant = '';
              if (event.type === 'text' && typeof event.data === 'string') assistant += event.data;
              if (event.type === 'error' || event.type === 'max_turns_reached') failed = true;
              if (event.type === 'end' && event.stopReason !== 'end_turn') failed = true;
              if (failed) return 'Grok did not complete its turn.';
              return event.type === 'end'
                ? assistant || 'Grok returned no assistant answer.'
                : null;
            },
            grokEnvironment(grokHome, authPath),
          );
        },
        () => context.onPhase?.('Waiting for the Grok sign-in to finish…'),
      );
    } catch (error) {
      if (timedOut && !context.signal.aborted) throw new RuntimeTimeoutError();
      throw error;
    } finally {
      stopDeadline();
    }
  },
});
