import { afterAll, expect, it, vi, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ChatContext } from '@pitchcrew/core';
import { cardInput } from '@pitchcrew/core';
import { codex } from '../src/codex/index.ts';
import { claudeCode } from '../src/claude-code/index.ts';
import { chatCli, runCli } from '../src/process.ts';

const mcpConfigs = vi.hoisted(() => [] as { path: string; mode: number; content: string }[]);
vi.mock('../src/process.ts', () => ({
  chatCli: vi.fn(async (_command, args: string[], context, extract) => {
    // Claude reads its MCP configuration file at startup; record it while the adapter owns it.
    const index = args.indexOf('--mcp-config');
    if (index >= 0) {
      const path = args[index + 1];
      mcpConfigs.push({
        path,
        mode: statSync(path).mode & 0o777,
        content: readFileSync(path, 'utf8'),
      });
    }
    extract({ type: 'thread.started', thread_id: '11111111-1111-4111-8111-111111111111' });
    return { reply: 'Fixture reply.' };
  }),
  detectCli: vi.fn(),
  promptFor: vi.fn(),
  runCli: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mcpConfigs.length = 0;
});
const runDirectory = mkdtempSync(join(tmpdir(), 'pitchcrew-adapter-'));
afterAll(() => {
  if (!resolve(runDirectory).startsWith(resolve(tmpdir(), 'pitchcrew-adapter-')))
    throw new Error('Refusing unsafe cleanup target.');
  rmSync(runDirectory, { recursive: true, force: true });
});
const context: ChatContext = {
  card: null,
  role: {
    id: 'scout',
    name: 'Scout',
    description: 'Fixture',
    runtime: 'codex',
    model: 'fixture-model',
    reasoning: 'high',
    enabled: true,
    instructions: 'Fixture',
  },
  profile: [],
  messages: [],
  request: 'Next request.',
  directory: runDirectory,
  session: { directory: '/fixture/session' },
  mcp: {
    command: 'node',
    args: ['mcp'],
    env: { PITCHCREW_RUN_TOKEN: 'fresh-token', PITCHCREW_DAEMON_URL: 'http://127.0.0.1:1' },
  },
  signal: new AbortController().signal,
  onMessage: () => {},
};
it.each(['fresh', 'resumed', 'ephemeral', 'isolated', 'workflow'] as const)(
  'requires scoped Pitchcrew tools and approves their runtime calls for %s Codex turns',
  async (mode) => {
    const turn = {
      ...context,
      session:
        mode === 'ephemeral'
          ? undefined
          : {
              ...context.session!,
              id: mode === 'resumed' ? '11111111-1111-4111-8111-111111111111' : undefined,
            },
    };
    if (mode === 'workflow')
      await codex.run({
        ...turn,
        card: {
          ...cardInput.parse({ company: 'Fixture', title: 'Engineer' }),
          id: '11111111-1111-4111-8111-111111111111',
          state: 'lead',
          fit: null,
          owner: null,
          packet: null,
          feedback: [],
          createdAt: '',
          updatedAt: '',
          sample: true,
        },
      });
    else
      await codex.chat({
        ...turn,
        ...(mode === 'isolated' ? { purpose: 'source-extraction' as const } : {}),
      });
    const args =
      mode === 'workflow'
        ? vi.mocked(runCli).mock.calls[0][1]
        : vi.mocked(chatCli).mock.calls[0][1];
    expect(args).toContain('mcp_servers.pitchcrew.default_tools_approval_mode="approve"');
    expect(args).toContain('mcp_servers.pitchcrew.required=true');
    expect(args).toContain(
      'mcp_servers.pitchcrew.env_vars=["PITCHCREW_RUN_TOKEN","PITCHCREW_DAEMON_URL"]',
    );
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args).toEqual(
      expect.arrayContaining(['--sandbox', 'read-only', 'shell_tool', 'unified_exec']),
    );
  },
);
it('starts and resumes Codex sessions while retaining fresh scoped tools and sandbox restrictions', async () => {
  const onSession = vi.fn();
  await codex.chat({ ...context, onSession });
  expect(onSession).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
  const first = vi.mocked(chatCli).mock.calls[0];
  expect(first[1]).not.toContain('--ephemeral');
  expect(first[1]).not.toContain('resume');
  await codex.chat({
    ...context,
    session: { ...context.session!, id: '11111111-1111-4111-8111-111111111111' },
    mcp: { ...context.mcp, env: { ...context.mcp.env, PITCHCREW_RUN_TOKEN: 'next-token' } },
  });
  const resumed = vi.mocked(chatCli).mock.calls[1];
  expect(resumed[1].slice(-3)).toEqual(['resume', '11111111-1111-4111-8111-111111111111', '-']);
  expect(resumed[1]).toEqual(
    expect.arrayContaining([
      '--ignore-user-config',
      '--ignore-rules',
      '--sandbox',
      'read-only',
      'shell_tool',
      'unified_exec',
      'features.apps=false',
      'features.hooks=false',
    ]),
  );
  expect(resumed[2].mcp.env.PITCHCREW_RUN_TOKEN).toBe('next-token');
});
it('assigns Claude session identity and refreshes strict MCP configuration on resume', async () => {
  const onSession = vi.fn();
  await claudeCode.chat({ ...context, onSession });
  const first = vi.mocked(chatCli).mock.calls[0][1];
  const id = first[first.indexOf('--session-id') + 1];
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  expect(onSession).toHaveBeenCalledWith(id);
  expect(first).not.toContain('--no-session-persistence');
  await claudeCode.chat({
    ...context,
    session: { directory: '/fixture/session', id },
    mcp: { ...context.mcp, env: { ...context.mcp.env, PITCHCREW_RUN_TOKEN: 'next-token' } },
  });
  const flags = vi.mocked(chatCli).mock.calls[1][1];
  expect(flags[flags.indexOf('--resume') + 1]).toBe(id);
  expect(flags).toEqual(
    expect.arrayContaining([
      '--restricted',
      '--tools',
      '',
      '--strict-mcp-config',
      '--permission-mode',
      'dontAsk',
    ]),
  );
  // The token travels in a private per-launch file, never on the process command line.
  const configPath = flags[flags.indexOf('--mcp-config') + 1];
  expect(configPath.startsWith(join(runDirectory, 'pitchcrew-mcp-'))).toBe(true);
  expect(mcpConfigs[0].path).not.toBe(configPath);
  expect(mcpConfigs[1].path).toBe(configPath);
  expect(JSON.parse(mcpConfigs[1].content).mcpServers.pitchcrew.env.PITCHCREW_RUN_TOKEN).toBe(
    'next-token',
  );
  if (process.platform !== 'win32') expect(mcpConfigs[1].mode).toBe(0o600);
  for (const call of vi.mocked(chatCli).mock.calls)
    expect(call[1].some((arg) => /fresh-token|next-token/.test(arg))).toBe(false);
  // The token-bearing file is removed once the CLI exits.
  expect(() => statSync(configPath)).toThrow();
});
it('retains ephemeral isolation for ordinary turns without a conversation session', async () => {
  await codex.chat({ ...context, session: undefined });
  await claudeCode.chat({ ...context, session: undefined });
  expect(vi.mocked(chatCli).mock.calls[0][1]).toContain('--ephemeral');
  expect(vi.mocked(chatCli).mock.calls[1][1]).toContain('--no-session-persistence');
});
it('does not resume a source-discussion session during isolated extraction', async () => {
  const isolated: ChatContext = {
    ...context,
    purpose: 'source-extraction',
    sourceText: 'Fictional source.',
    session: { directory: '/contaminated/session', id: '11111111-1111-4111-8111-111111111111' },
  };
  await codex.chat(isolated);
  await claudeCode.chat(isolated);
  const codexFlags = vi.mocked(chatCli).mock.calls[0][1];
  const claudeFlags = vi.mocked(chatCli).mock.calls[1][1];
  expect(codexFlags).toContain('--ephemeral');
  expect(codexFlags).not.toContain('resume');
  expect(claudeFlags).toContain('--no-session-persistence');
  expect(claudeFlags).not.toContain('--resume');
});
it('enables Claude partial message streaming for workflow runs with live callbacks', async () => {
  const { messages: _messages, session: _session, ...workflowBase } = context;
  const workflow = {
    ...workflowBase,
    card: {
      id: 'card-1',
      ...cardInput.parse({ company: 'Fictional', title: 'Engineer' }),
      state: 'drafting' as const,
      owner: 'writer' as const,
      fit: null,
      packet: null,
      sample: false,
      feedback: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  };
  await claudeCode.run({ ...workflow, onPhase: vi.fn(), onActivity: vi.fn() });
  await claudeCode.run(workflow);
  expect(vi.mocked(runCli).mock.calls[0][1]).toContain('--include-partial-messages');
  expect(vi.mocked(runCli).mock.calls[1][1]).not.toContain('--include-partial-messages');
});
