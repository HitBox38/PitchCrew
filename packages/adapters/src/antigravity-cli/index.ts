import type { ChatContext, RunContext } from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asRecord } from '../activity/native-tools.ts';
import { findRuntimeExecutable } from '../maintenance/installation.ts';
import { detectCli, runCliText, withChat } from '../process.ts';
import { modelReasoning } from '../reasoning.ts';
import { applicationIsolationProblem, cliEnv, withApplicationSession } from './isolation.ts';

const extendedReasoning = modelReasoning(['low', 'medium', 'high', 'xhigh'], 'medium');
const standardReasoning = modelReasoning(['low', 'medium', 'high'], 'medium');
const executable = async () => (await findRuntimeExecutable('agy')) ?? 'agy';

/** Session-only settings: allow Pitchcrew MCP tools and deny built-in shell/file/web tools. */
const sessionSettings = {
  agentMode: '',
  toolPermission: 'request-review',
  allowNonWorkspaceAccess: false,
  disableSlashCommands: true,
  permissions: {
    allow: ['mcp(pitchcrew/*)'],
    deny: [
      'command(*)',
      'read_file(*)',
      'write_file(*)',
      'read_url(*)',
      'execute_url(*)',
      'download_url(*)',
    ],
  },
};

const launch = async (
  command: string,
  context: RunContext | ChatContext,
  prompt: string,
  env: NodeJS.ProcessEnv,
  settings: object,
  isolated: boolean,
) => {
  const agentsDir = join(context.directory, '.agents');
  const mcpConfigPath = join(agentsDir, 'mcp_config.json');
  const settingsPath = join(context.directory, `antigravity-settings-${randomUUID()}.json`);
  await mkdir(agentsDir, { recursive: true, mode: 0o700 });
  let wroteMcp = false;
  try {
    if (context.purpose !== 'source-extraction') {
      await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { pitchcrew: context.mcp } }), {
        mode: 0o600,
        flag: 'wx',
      });
      wroteMcp = true;
    }
    const permissions =
      context.purpose === 'source-extraction'
        ? { ...sessionSettings.permissions, allow: [] }
        : sessionSettings.permissions;
    await writeFile(
      settingsPath,
      JSON.stringify({ ...sessionSettings, permissions, ...settings }),
      {
        mode: 0o600,
        flag: 'wx',
      },
    );
    const args = [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--settings',
      settingsPath,
    ];
    if (isolated) args.push('--agent', 'pitchcrew');
    if (context.role.model) args.push('--model', context.role.model);
    if (context.role.reasoning) args.push('--effort', context.role.reasoning);
    const stdinPayload = `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;
    return await runCliText(
      command,
      args,
      context,
      stdinPayload,
      (event) => {
        if (event.event !== 'result') return null;
        const result = asRecord(event.result);
        return result?.status === 'SUCCESS' && typeof result.response === 'string'
          ? result.response
          : null;
      },
      env,
      (event) => {
        if (event.event !== 'result') return null;
        const result = asRecord(event.result);
        if (!result || result.status === 'SUCCESS') return null;
        return typeof result.error === 'string' && result.error.trim()
          ? result.error.trim()
          : `Antigravity CLI ended with status ${String(result.status ?? 'unknown')}.`;
      },
    );
  } finally {
    await Promise.all([
      wroteMcp && rm(mcpConfigPath, { force: true }).catch(() => {}),
      rm(settingsPath, { force: true }).catch(() => {}),
    ]);
  }
};

export const antigravityCli = withChat({
  id: 'antigravity-cli',
  applicationIsolation: true,
  applicationIsolationProblem,
  customReasoning: true,
  // https://antigravity.google/docs/models
  models: [
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon', reasoning: extendedReasoning },
    { value: 'gemini-4-carbon', label: 'Gemini 4 Carbon', reasoning: standardReasoning },
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', reasoning: extendedReasoning },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', reasoning: standardReasoning },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', reasoning: standardReasoning },
  ],
  detect: async () => detectCli('antigravity-cli', await executable(), undefined, cliEnv),
  launch: async (context, prompt) => {
    if (context.signal.aborted) throw new Error('Run cancelled.');
    const command = await executable();
    if (!context.purpose && 'messages' in context)
      return launch(command, context, prompt, cliEnv, {}, false);
    return withApplicationSession(command, context, (session, env, settings) =>
      launch(command, session, prompt, env, settings, true),
    );
  },
});
