import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asRecord } from '../activity/native-tools.ts';
import { detectCli, runCliText, withChat } from '../process.ts';
import { modelReasoning } from '../reasoning.ts';

const extendedReasoning = modelReasoning(['low', 'medium', 'high', 'xhigh'], 'medium');
const standardReasoning = modelReasoning(['low', 'medium', 'high'], 'medium');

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
  detect: () => detectCli('antigravity-cli', 'agy'),
  launch: async (context, prompt) => {
    if (context.signal.aborted) throw new Error('Run cancelled.');
    const agentsDir = join(context.directory, '.agents');
    const mcpConfigPath = join(agentsDir, 'mcp_config.json');
    await mkdir(agentsDir, { recursive: true, mode: 0o700 });
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { pitchcrew: context.mcp } }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--input-format',
      'text',
      '--disable-slash-commands',
      '--mode',
      'default',
    ];
    if (context.role.model) args.push('--model', context.role.model);
    if (context.role.reasoning) args.push('--effort', context.role.reasoning);
    try {
      return await runCliText(
        'agy',
        args,
        context,
        prompt,
        (event) => {
          if (event.event !== 'result') return null;
          const result = asRecord(event.result);
          return result?.status === 'SUCCESS' && typeof result.response === 'string'
            ? result.response
            : null;
        },
        {},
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
      await rm(mcpConfigPath, { force: true }).catch(() => {});
    }
  },
});
