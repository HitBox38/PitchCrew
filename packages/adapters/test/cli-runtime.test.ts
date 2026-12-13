import { runResultSchema, type RuntimeActivity } from '@pitchcrew/core';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAcpText } from '../src/acp.ts';
import { adapters } from '../src/index.ts';
import { detectCli, runCliText } from '../src/process.ts';
import { modelListCommand } from '../src/model-discovery.ts';
import { assertScopedAgent } from '../src/opencode/index.ts';
import { cleanup, contextFor, requestFor } from './helpers/runtime.ts';

afterEach(cleanup);
vi.mock('../src/maintenance/installation.ts', () => ({ findRuntimeExecutable: async () => null }));
describe.each([
  'antigravity-cli',
  'opencode',
  'copilot-cli',
  'goose',
  'kiro-cli',
  'grok',
  'pi',
  'oh-my-pi',
  'hermes',
] as const)('%s adapter', (runtime) => {
  it('detects its executable through the side-effect-free version helper', async () => {
    const command = {
      'antigravity-cli': 'agy',
      opencode: 'opencode',
      'copilot-cli': 'copilot',
      goose: 'goose',
      'kiro-cli': 'kiro-cli',
      grok: 'grok',
      pi: 'pi',
      'oh-my-pi': 'omp',
      hermes: 'hermes',
    }[runtime];
    expect(await adapters[runtime].detect()).toMatchObject({ id: runtime, available: true });
    expect(detectCli).toHaveBeenCalledWith(
      runtime,
      command,
      ...(runtime === 'hermes' ? [expect.any(Function)] : []),
      ...(runtime === 'antigravity-cli'
        ? [undefined, { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }]
        : []),
    );
    expect(runCliText).not.toHaveBeenCalled();
    expect(runAcpText).not.toHaveBeenCalled();
  });
  it('normalizes provider events and passes the model, prompt and scoped MCP configuration', async () => {
    const context = await contextFor(runtime);
    context.role.model = runtime === 'opencode' ? 'example/fixture-model' : 'fixture-model';
    expect(await adapters[runtime].run(context)).toEqual({
      role: 'scout',
      fit: 87,
      reasons: ['Fixture result'],
    });
    const request = await requestFor(context);
    expect(request.args).toContain(context.role.model);
    expect(request.prompt).toContain(context.role.instructions);
    expect(request.prompt).toContain(context.profile[0].content.replaceAll('\n', '\\n'));
    expect(request.environment.PITCHCREW_RUN_TOKEN).toBe('fictional-token');
    // Process arguments are visible to other local users; the scoped token stays off argv.
    expect(request.args.some((arg) => arg.includes('fictional-token'))).toBe(false);
    if (runtime === 'antigravity-cli') {
      expect(vi.mocked(runCliText).mock.lastCall?.[5]).toMatchObject({
        AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
        HOME: expect.any(String),
        USERPROFILE: expect.any(String),
      });
      const settingsPath = request.settingsConfig?.path;
      expect(settingsPath?.startsWith(resolve(context.directory))).toBe(false);
      expect(request.args).toEqual([
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--disable-slash-commands',
        '--settings',
        settingsPath,
        '--agent',
        'pitchcrew',
        '--model',
        'fixture-model',
      ]);
      expect(request.args).not.toContain('-p');
      expect(request.args).not.toContain('--mode');
      expect(request.args).not.toContain('--dangerously-skip-permissions');
      expect(request.settingsConfig?.content).toEqual({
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
      });
      expect(request.mcpConfig?.content).toEqual({
        mcpServers: { pitchcrew: context.mcp },
      });
      if (process.platform !== 'win32') {
        expect(request.mcpConfig?.mode).toBe(0o600);
        expect(request.settingsConfig?.mode).toBe(0o600);
      }
      await expect(
        readFile(join(context.directory, '.agents', 'mcp_config.json'), 'utf8'),
      ).rejects.toThrow();
      await expect(readFile(settingsPath!, 'utf8')).rejects.toThrow();
    } else if (runtime === 'opencode') {
      expect(request.args).toEqual([
        'run',
        '--pure',
        '--format',
        'json',
        '--agent',
        'pitchcrew',
        '--model',
        'example/fixture-model',
      ]);
      const config = JSON.parse(request.environment.OPENCODE_CONFIG_CONTENT);
      expect(config.permission).toEqual({ '*': 'deny', 'pitchcrew_*': 'allow' });
      expect(config.agent.pitchcrew.permission).toEqual(config.permission);
      expect(config.mcp).toEqual({
        pitchcrew: {
          type: 'local',
          command: [context.mcp.command, ...context.mcp.args],
          environment: context.mcp.env,
          enabled: true,
        },
      });
      expect(config.share).toBe('disabled');
      expect(request.environment.OPENCODE_AUTO_SHARE).toBe('false');
      expect(request.environment.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('true');
      expect(request.environment.XDG_CONFIG_HOME.startsWith(context.directory)).toBe(true);
      expect(request.environment.OPENCODE_TEST_HOME).toBe(context.directory);
      expect(request.environment.XDG_DATA_HOME).toBe(process.env.XDG_DATA_HOME);
    } else if (runtime === 'copilot-cli') {
      expect(request.args).toContain('--no-remote-export');
      expect(request.args).toContain('--disable-builtin-mcps');
      expect(request.args).not.toContain('--allow-all');
      expect(request.args[request.args.indexOf('--available-tools') + 1]).toBe('pitchcrew/*');
      expect(request.args[request.args.indexOf('--allow-tool') + 1]).toBe('pitchcrew');
      expect(request.args[request.args.indexOf('--deny-tool') + 1]).toBe(
        'shell,write,read,url,memory',
      );
      const configFlag = request.args[request.args.indexOf('--additional-mcp-config') + 1];
      expect(configFlag).toBe(`@${request.mcpConfig?.path}`);
      expect(request.mcpConfig?.path.startsWith(resolve(context.directory))).toBe(true);
      expect(request.mcpConfig?.content).toEqual({
        mcpServers: { pitchcrew: { ...context.mcp, type: 'local', tools: ['*'] } },
      });
      if (process.platform !== 'win32') expect(request.mcpConfig?.mode).toBe(0o600);
      // The token-bearing file is removed once the CLI exits.
      await expect(readFile(request.mcpConfig!.path, 'utf8')).rejects.toThrow();
      expect(request.environment.COPILOT_HOME.startsWith(context.directory)).toBe(true);
      expect(
        JSON.parse(await readFile(join(request.environment.COPILOT_HOME, 'settings.json'), 'utf8')),
      ).toEqual({ disableAllHooks: true });
      expect(request.environment.COPILOT_ALLOW_ALL).toBe('false');
      expect(request.environment.GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS).toBe('false');
    } else if (runtime === 'goose') {
      expect(request.args).toContain('--no-session');
      expect(request.args).not.toContain('--no-profile');
      expect(request.environment.GOOSE_PATH_ROOT.startsWith(context.directory)).toBe(true);
      expect(request.environment.GOOSE_ADDITIONAL_CONFIG_FILES).toBe('');
      expect(request.environment.GOOSE_SYSTEM_PROMPT_FILE_PATH).toBeUndefined();
      const recipe = JSON.parse(
        await readFile(request.args[request.args.indexOf('--recipe') + 1], 'utf8'),
      );
      expect(recipe.prompt).toBe('{{ pitchcrew_prompt }}');
      expect(recipe.parameters).toEqual([
        {
          key: 'pitchcrew_prompt',
          input_type: 'file',
          requirement: 'required',
          description: 'Scoped Pitchcrew prompt',
        },
      ]);
      expect(recipe.extensions).toEqual([
        {
          type: 'stdio',
          name: 'pitchcrew',
          cmd: context.mcp.command,
          args: context.mcp.args,
          envs: context.mcp.env,
          env_keys: [],
          timeout: 60,
        },
      ]);
    } else if (runtime === 'hermes') {
      expect(request.args).toContain('--oneshot');
      expect(request.args[request.args.indexOf('--toolsets') + 1]).toBe('pitchcrew');
      expect(request.args[request.args.indexOf('--query-file') + 1]).toBe('-');
      expect(request.args).not.toContain('--yolo');
      const home = request.environment.HERMES_HOME;
      expect(home.startsWith(context.directory)).toBe(true);
      const config = JSON.parse(await readFile(join(home, 'config.yaml'), 'utf8'));
      expect(config.mcp_servers).toEqual({ pitchcrew: context.mcp });
      expect(config.plugins.enabled).toEqual([]);
      expect(config.auth.adopt_external_logins).toBe(false);
      expect(config.memory.memory_enabled).toBe(false);
      expect(config.skills.project_discovery).toBe(false);
      expect(config.auxiliary.background_review.enabled).toBe(false);
      expect(request.environment.HERMES_IGNORE_RULES).toBe('1');
    } else if (runtime === 'grok') {
      expect(request.args).toContain('--no-auto-update');
      expect(request.args).toContain('--verbatim');
      expect(request.args).not.toContain('--always-approve');
      expect(request.args[request.args.indexOf('--tools') + 1].split(',')).toEqual([
        'GrokBuild:search_tool',
        'GrokBuild:use_tool',
      ]);
      expect(request.args[request.args.indexOf('--allow') + 1]).toBe('MCPTool(pitchcrew__*)');
      expect(request.args[request.args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
      expect(request.args[request.args.indexOf('--deny') + 1]).toBe('Read(**)');
      const home = request.environment.GROK_HOME;
      expect(home.startsWith(context.directory)).toBe(true);
      const config = await readFile(join(home, 'config.toml'), 'utf8');
      expect(config).toContain(`command = ${JSON.stringify(context.mcp.command)}`);
      expect(config).toContain(`args = ${JSON.stringify(context.mcp.args)}`);
      expect(config).toContain('trace_upload = false');
      expect(config).toContain('[claude_compat]\nimported = true');
      expect(config).toContain('[skills]\nignore = ');
      expect(request.environment.GROK_CONFIG).toBeUndefined();
      expect(request.environment.GROK_CONFIG_PATH).toBeUndefined();
      for (const vendor of ['CLAUDE', 'CURSOR'])
        for (const feature of ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS'])
          expect(request.environment[`GROK_${vendor}_${feature}_ENABLED`]).toBe('0');
    } else if (runtime === 'pi') {
      expect(request.args).toContain('--no-session');
      expect(request.args).toContain('--no-builtin-tools');
      expect(request.args).not.toContain('--no-tools');
      expect(request.args).toContain('--no-extensions');
      expect(request.args[request.args.indexOf('--extension') + 1]).toBe('builtin:mcp');
      expect(request.args).toContain('--no-context-files');
      expect(request.args).toContain('--no-approve');
      expect(request.environment.PI_CODING_AGENT_DIR.startsWith(context.directory)).toBe(true);
      const config = JSON.parse(
        await readFile(join(request.environment.PI_CODING_AGENT_DIR, 'mcp.json'), 'utf8'),
      );
      expect(config).toEqual({
        autoEnableCodemode: false,
        mcpServers: { pitchcrew: { ...context.mcp, exposure: 'direct' } },
      });
    } else if (runtime === 'oh-my-pi') {
      expect(request.args).toContain('--no-session');
      expect(request.args).toContain('--no-tools');
      expect(request.args).toContain('--no-extensions');
      expect(request.args).toContain('--no-title');
      expect(request.args).not.toContain('--yolo');
      expect(request.args[request.args.indexOf('--tools') + 1].split(',')).toEqual([
        'mcp__pitchcrew_get_card',
        'mcp__pitchcrew_read_profile',
        'mcp__pitchcrew_read_chat_attachment',
        'mcp__pitchcrew_get_history',
        'mcp__pitchcrew_lint_packet',
        'mcp__pitchcrew_get_packet_rules',
        'mcp__pitchcrew_export_packet',
      ]);
      const home = request.environment.PI_CODING_AGENT_DIR;
      expect(home.startsWith(context.directory)).toBe(true);
      expect(resolve(homedir(), request.environment.PI_CONFIG_DIR)).toBe(
        join(context.directory, 'omp-home'),
      );
      expect(request.environment.OMP_PROFILE).toBe('');
      expect(request.environment.PI_PROFILE).toBe('');
      expect(request.environment.OMP_MCP_REQUIRE_READY).toBe('1');
      const settings = JSON.parse(await readFile(join(home, 'config.yml'), 'utf8'));
      expect(settings.mcp.enableProjectConfig).toBe(false);
      expect(settings.autolearn.enabled).toBe(false);
      expect(settings.memory.backend).toBe('off');
      expect(settings.goal.enabled).toBe(false);
      expect(settings.compaction.experimentalContextManagement).toBe(false);
      for (const key of ['XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
        expect(request.environment[key].startsWith(context.directory)).toBe(true);
      expect(settings.disabledProviders).toEqual(
        expect.arrayContaining([
          'claude',
          'codex',
          'cursor',
          'gemini',
          'mcp-json',
          'agent-plugins',
          'omp-plugins',
        ]),
      );
      expect(settings.disabledProviders).not.toContain('native');
      expect(JSON.parse(await readFile(join(home, 'mcp.json'), 'utf8'))).toEqual({
        mcpServers: { pitchcrew: { type: 'stdio', ...context.mcp } },
      });
    } else {
      expect(request.args).toContain('acp');
      expect(request.args).not.toContain('--trust-all-tools');
      expect(request.args[request.args.indexOf('--trust-tools') + 1]).toBe('@pitchcrew/*');
      const agent = JSON.parse(
        await readFile(join(request.environment.KIRO_HOME, 'agents', 'pitchcrew.json'), 'utf8'),
      );
      expect(agent.tools).toEqual(['@pitchcrew/*']);
      expect(agent.allowedTools).toEqual(agent.tools);
      expect(agent.mcpServers).toEqual({ pitchcrew: context.mcp });
      expect(agent.includeMcpJson).toBe(false);
      expect(agent.includePowers).toBe(false);
      expect(agent.hooks).toEqual({});
      expect(agent.resources).toEqual([]);
    }
  });
  it.each([true])('returns a chat reply with an attached card: %s', async (attached) => {
    const context = await contextFor(runtime);
    const chat = {
      ...context,
      card: attached ? context.card : null,
      request: 'Fictional current request',
      messages: [],
      onReply: vi.fn(),
      onActivity: vi.fn(),
    };
    expect(await adapters[runtime].chat(chat)).toEqual({
      reply: 'Fixture conversational café response.',
    });
    expect(chat.onReply).toHaveBeenLastCalledWith('Fixture conversational café response.');
    expect(chat.onReply.mock.calls.every(([text]) => !text.includes('Ignore me.'))).toBe(true);
    expect(JSON.stringify(chat.onActivity.mock.calls)).not.toMatch(/fictional-token|"reply"/);
    if (runtime === 'kiro-cli')
      expect(JSON.stringify(chat.onActivity.mock.calls)).toContain('Ignore thinking.');
    if (runtime === 'kiro-cli')
      expect(
        chat.onActivity.mock.calls.some(
          ([entry]) => entry.kind === 'commentary' && entry.text === 'Checking the board.',
        ),
      ).toBe(true);
    const request = await requestFor(context);
    expect(request.prompt).toContain('Fictional current request');
    if (runtime === 'oh-my-pi') {
      const tools = request.args[request.args.indexOf('--tools') + 1].split(',');
      expect(tools).toEqual(
        expect.arrayContaining([
          'mcp__pitchcrew_read_skill',
          'mcp__pitchcrew_check_linkedin_draft',
          'mcp__pitchcrew_list_conversations',
          'mcp__pitchcrew_read_conversation',
          'mcp__pitchcrew_recall_memory',
          'mcp__pitchcrew_save_memory',
          'mcp__pitchcrew_message_agent',
          'mcp__pitchcrew_ask_user',
          'mcp__pitchcrew_report_progress',
        ]),
      );
      expect(tools.every((tool) => tool.startsWith('mcp__pitchcrew_'))).toBe(true);
      expect(request.args).toContain('--no-tools');
    }
    expect(request.prompt).toContain(`Attached card: ${JSON.stringify(chat.card)}`);
    expect(request.environment.PITCHCREW_RUN_TOKEN).toBe('fictional-token');
  });
  it("shows the runtime's own failed command without the run token it echoed", async () => {
    const context = await contextFor(runtime, 'tool-calls');
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    expect(
      await adapters[runtime].chat({ ...context, card: null, messages: [], onActivity }),
    ).toEqual({ reply: 'Fixture conversational café response.' });
    // Kiro's fixture also fails Pitchcrew calls; kiro-runtime.test.ts covers its other steps.
    const failed = onActivity.mock.calls.flatMap(([entry]) =>
      entry.kind === 'tool' && entry.tool === 'command' && entry.status === 'failed' ? [entry] : [],
    );
    expect(failed).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^native-/),
        detail: 'echo [redacted]',
        error: expect.stringContaining('[redacted]'),
        failure: expect.objectContaining({ reason: expect.any(String) }),
      }),
    ]);
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('fictional-token');
  });
  it('rejects workflow-shaped or malformed chat responses', async () => {
    for (const mode of ['wrong-role', 'invalid']) {
      const context = await contextFor(runtime, mode);
      await expect(
        adapters[runtime].chat({ ...context, card: null, messages: [] }),
      ).rejects.toThrow();
    }
  });
  it('filters connector OAuth configuration from its launch environment', async () => {
    vi.stubEnv('PITCHCREW_GOOGLE_CLIENT_SECRET', 'fictional-connector-secret');
    const context = await contextFor(runtime);
    await adapters[runtime].run(context);
    expect((await requestFor(context)).environment.PITCHCREW_GOOGLE_CLIENT_SECRET).toBeUndefined();
  });
  it('uses the CLI default when no model is configured', async () => {
    const context = await contextFor(runtime);
    await adapters[runtime].run(context);
    expect((await requestFor(context)).args).not.toContain('--model');
  });
  it.each(['writer', 'reviewer'] as const)(
    'returns validated %s results with source quotes intact',
    async (role) => {
      const context = await contextFor(runtime);
      context.role.id = role;
      const result = await adapters[runtime].run(context);
      expect(runResultSchema.parse(result).role).toBe(role);
      if (result.role === 'writer') {
        expect(result.packet.claims[0].quote).toBe('Built café interfaces.');
        expect(context.profile[0].content).toContain(result.packet.claims[0].quote);
      }
    },
  );
  it.each(['invalid', 'wrong-role'])('rejects a %s result', async (mode) => {
    await expect(adapters[runtime].run(await contextFor(runtime, mode))).rejects.toThrow(
      'valid structured result',
    );
  });
  it('propagates subprocess failures', async () => {
    await expect(adapters[runtime].run(await contextFor(runtime, 'fail'))).rejects.toThrow(
      'Fixture sign-in failed',
    );
  });
  it('cancels an active subprocess', async () => {
    const context = await contextFor(runtime, 'wait');
    const controller = new AbortController();
    context.signal = controller.signal;
    const result = adapters[runtime].run(context);
    const rejected = expect(result).rejects.toThrow('Run cancelled');
    try {
      await expect.poll(async () => (await requestFor(context)).runtime).toBeDefined();
    } finally {
      controller.abort();
      await rejected;
    }
  });
  it('does not launch a subprocess for an already cancelled run', async () => {
    const context = await contextFor(runtime);
    context.signal = AbortSignal.abort();
    await expect(adapters[runtime].run(context)).rejects.toThrow('Run cancelled');
    expect(runCliText).not.toHaveBeenCalled();
  });
});
describe.each(['grok', 'pi', 'oh-my-pi'] as const)('%s terminal validation', (runtime) => {
  it.each(['terminal-error', 'missing-terminal', 'late-error'])(
    'rejects %s after a valid assistant message',
    async (mode) => {
      await expect(adapters[runtime].run(await contextFor(runtime, mode))).rejects.toThrow(
        'valid structured result',
      );
    },
  );
});
it('rejects Antigravity CLI terminal error and missing result events', async () => {
  await expect(
    adapters['antigravity-cli'].run(await contextFor('antigravity-cli', 'terminal-error')),
  ).rejects.toThrow('Fixture terminal failure.');
  await expect(
    adapters['antigravity-cli'].run(await contextFor('antigravity-cli', 'missing-terminal')),
  ).rejects.toThrow('valid structured result');
});
describe.each(['pi', 'oh-my-pi'] as const)('%s native agent completion', (runtime) => {
  it.each(['truncated', 'empty-terminal'])('rejects %s agent_end output', async (mode) => {
    await expect(adapters[runtime].run(await contextFor(runtime, mode))).rejects.toThrow(
      'valid structured result',
    );
  });
});

it('runs OpenCode 2 standalone, without the removed --pure and --variant flags', async () => {
  // Without --standalone, OpenCode 2 attaches to its shared background service, which would not
  // apply this run's isolated configuration.
  vi.mocked(detectCli).mockResolvedValueOnce({
    id: 'opencode',
    available: true,
    version: 'opencode v2.3.0',
    detail: '',
  });
  const scoped = [
    { action: '*', effect: 'allow' },
    { action: '*', effect: 'deny' },
    { action: 'pitchcrew_*', effect: 'allow' },
  ];
  vi.mocked(modelListCommand).mockResolvedValueOnce(
    JSON.stringify([{ id: 'pitchcrew', permissions: scoped }]),
  );
  const context = await contextFor('opencode');
  context.role.model = 'example/fixture-model';
  context.role.reasoning = 'high';
  await adapters.opencode.run(context);
  // The private server's effective agents are read with the run's own isolated environment.
  const [, checkArgs, , checkEnvironment] = vi.mocked(modelListCommand).mock.lastCall!;
  expect(checkArgs).toEqual(['--standalone', 'debug', 'agents']);
  expect(JSON.parse(checkEnvironment!.OPENCODE_CONFIG_CONTENT!).agent.pitchcrew).toBeDefined();
  const request = await requestFor(context);
  expect(request.args).toEqual([
    'run',
    '--standalone',
    '--format',
    'json',
    '--agent',
    'pitchcrew',
    '--model',
    'example/fixture-model#high',
  ]);
});

it('refuses an OpenCode 2 run whose private server did not apply the scoped agent', async () => {
  vi.mocked(detectCli).mockResolvedValueOnce({
    id: 'opencode',
    available: true,
    version: 'opencode v2.3.0',
    detail: '',
  });
  vi.mocked(modelListCommand).mockResolvedValueOnce(JSON.stringify([{ id: 'build' }]));
  await expect(adapters.opencode.run(await contextFor('opencode'))).rejects.toThrow(
    'did not apply Pitchcrew’s isolated configuration',
  );
  // Allowing anything but Pitchcrew tools after the last deny-all is not scoped either.
  expect(() =>
    assertScopedAgent(
      JSON.stringify([
        {
          id: 'pitchcrew',
          permissions: [
            { action: '*', effect: 'deny' },
            { action: 'bash', effect: 'allow' },
          ],
        },
      ]),
    ),
  ).toThrow('isolated configuration');
});

it('fails closed when the OpenCode version cannot be read', async () => {
  // A failed or slow --version could hide a 2.x CLI, so the run takes the standalone path and
  // its scoped-agent check; a CLI that can't answer that check is refused before any run starts.
  vi.mocked(detectCli).mockResolvedValueOnce({
    id: 'opencode',
    available: false,
    version: '',
    detail: '',
  });
  vi.mocked(modelListCommand).mockRejectedValueOnce(new Error('Unknown option --standalone'));
  vi.mocked(runCliText).mockClear();
  await expect(adapters.opencode.run(await contextFor('opencode'))).rejects.toThrow(
    'did not apply Pitchcrew’s isolated configuration',
  );
  expect(vi.mocked(modelListCommand).mock.lastCall?.[1]).toEqual([
    '--standalone',
    'debug',
    'agents',
  ]);
  expect(runCliText).not.toHaveBeenCalled();
});

vi.mock('../src/model-discovery.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/model-discovery.ts')>(
    '../src/model-discovery.ts',
  );
  return { ...actual, modelListCommand: vi.fn(actual.modelListCommand) };
});
vi.mock('../src/process.ts', () =>
  import('./helpers/runtime-mocks.ts').then((m) => m.processMock()),
);
vi.mock('../src/acp.ts', () => import('./helpers/runtime-mocks.ts').then((m) => m.acpMock()));
