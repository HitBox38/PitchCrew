import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asRecord } from '../activity/native-tools.ts';
import { findRuntimeExecutable } from '../maintenance/installation.ts';
import { detectCli, runCliText, withChat } from '../process.ts';
import { modelReasoning } from '../reasoning.ts';

const extendedReasoning = modelReasoning(['low', 'medium', 'high', 'xhigh'], 'medium');
const standardReasoning = modelReasoning(['low', 'medium', 'high'], 'medium');
const executable = async () => (await findRuntimeExecutable('agy')) ?? 'agy';
// Updates belong to the installer. An in-place update would invalidate T3 Code's active release.
const cliEnv = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };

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

export const antigravityCli = withChat({
  id: 'antigravity-cli',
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
    const agentsDir = join(context.directory, '.agents');
    const mcpConfigPath = join(agentsDir, 'mcp_config.json');
    const settingsPath = join(context.directory, `antigravity-settings-${randomUUID()}.json`);
    await mkdir(agentsDir, { recursive: true, mode: 0o700 });
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { pitchcrew: context.mcp } }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await writeFile(settingsPath, JSON.stringify(sessionSettings), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    const args = [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--settings',
      settingsPath,
    ];
    if (context.role.model) args.push('--model', context.role.model);
    if (context.role.reasoning) args.push('--effort', context.role.reasoning);
    const stdinPayload = `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;
    try {
      return await runCliText(
        await executable(),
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
        cliEnv,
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
        rm(mcpConfigPath, { force: true }).catch(() => {}),
        rm(settingsPath, { force: true }).catch(() => {}),
      ]);
    }
  },
});
