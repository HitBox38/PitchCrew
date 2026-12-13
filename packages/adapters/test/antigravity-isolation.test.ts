import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { antigravityCli } from '../src/antigravity-cli/index.ts';
import { detectCli, runCliText, runtimeEnvironment } from '../src/process.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

vi.mock('../src/maintenance/installation.ts', () => ({ findRuntimeExecutable: async () => 'agy' }));
vi.mock('../src/process.ts', async (original) => ({
  ...(await original<typeof import('../src/process.ts')>()),
  detectCli: vi.fn(),
  runCliText: vi.fn(),
}));

const installed = {
  id: 'antigravity-cli' as const,
  available: true,
  version: '1.5.30',
  detail: '',
};
let native: string;
beforeEach(async () => {
  native = (await contextFor('antigravity-cli')).directory;
  vi.stubEnv('USERPROFILE', native);
  vi.stubEnv('HOME', native);
  vi.stubEnv('AGY_ADC_AUTH', 'false');
  vi.mocked(detectCli).mockResolvedValue(installed);
});
afterEach(cleanup);

it('reports broken native settings before a review and clears the warning after repair', async () => {
  const context = await contextFor('antigravity-cli');
  const config = join(native, '.gemini', 'antigravity-cli');
  const path = join(config, 'settings.json');
  expect(await antigravityCli.detect()).toEqual(installed);
  await mkdir(config, { recursive: true });
  await writeFile(path, '{"fictional-private-setting":');
  await expect(antigravityCli.run(context)).rejects.toThrow('settings.json');
  const health = await antigravityCli.detect();
  expect(health).toMatchObject({
    available: true,
    detail: expect.stringContaining('settings.json'),
    applicationSettingsProblem: expect.stringContaining('settings.json'),
  });
  expect(health.applicationSettingsProblem).not.toContain('fictional-private-setting');
  expect(health.applicationSettingsProblem).not.toContain(native);
  expect(runCliText).not.toHaveBeenCalled();
  vi.mocked(runCliText).mockResolvedValueOnce(JSON.stringify({ reply: 'Still available' }));
  await expect(antigravityCli.chat({ ...context, messages: [] })).resolves.toMatchObject({
    reply: 'Still available',
  });

  await writeFile(path, '{"modelProvider":"gemini"}');
  expect(await antigravityCli.detect()).toEqual(installed);
});

it.each(['[]', 'null', '{}'.padEnd(1024 * 1024 + 1)])(
  'rejects a non-object or oversized settings file for isolated work (case %#)',
  async (contents) => {
    const config = join(native, '.gemini', 'antigravity-cli');
    await mkdir(config, { recursive: true });
    await writeFile(join(config, 'settings.json'), contents);
    expect((await antigravityCli.detect()).applicationSettingsProblem).toContain('settings.json');
  },
);

it('rechecks the executable before sending a corrected prompt on retry', async () => {
  const context = await contextFor('antigravity-cli');
  vi.mocked(detectCli)
    .mockResolvedValueOnce(installed)
    .mockResolvedValueOnce({
      ...installed,
      version: '1.5.29',
    });
  vi.mocked(runCliText).mockResolvedValueOnce('malformed');
  await expect(antigravityCli.run({ ...context, purpose: 'fit' })).rejects.toThrow('1.5.30');
  expect(runCliText).toHaveBeenCalledTimes(1);
});

it('starts each packet review attempt with no native tools, history or ambient configuration', async () => {
  const context = await contextFor('antigravity-cli');
  context.role = { ...context.role, id: 'reviewer', model: 'gemini-4-neon', reasoning: 'high' };
  context.purpose = 'application-review';
  context.card.description = 'Fictional raw source';
  await writeFile(join(context.directory, 'AGENTS.md'), 'Prior run instructions');
  const config = join(native, '.gemini', 'antigravity-cli');
  await mkdir(config, { recursive: true });
  await writeFile(
    join(config, 'settings.json'),
    JSON.stringify({
      modelProvider: 'gemini',
      agentMode: 'auto',
      permissions: { allow: ['command(*)'] },
    }),
  );
  vi.stubEnv('GEMINI_API_KEY', 'fictional-secret');
  const paths = new Set<string>();
  vi.mocked(runCliText).mockImplementation(async (command, args, session, stdin, _, env) => {
    expect(command).toBe('agy');
    expect(session.directory).not.toBe(context.directory);
    expect(env?.HOME).not.toBe(native);
    expect(env).toMatchObject({
      HOME: expect.any(String),
      USERPROFILE: env?.HOME,
      XDG_CONFIG_HOME: env?.HOME,
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    });
    expect(await readdir(env!.HOME!)).toEqual([]);
    paths.add(env!.HOME!);
    paths.add(session.directory);
    const settings = args[args.indexOf('--settings') + 1]!;
    expect(args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--settings',
      settings,
      '--agent',
      'pitchcrew',
      '--model',
      'gemini-4-neon',
      '--effort',
      'high',
    ]);
    const agent = join(session.directory, '.agents');
    expect(await readFile(join(agent, 'agents', 'pitchcrew.md'), 'utf8')).toContain(
      '\ntools: []\n',
    );
    const mcp = await readFile(join(agent, 'mcp_config.json'), 'utf8');
    expect(JSON.parse(mcp)).toEqual({ mcpServers: { pitchcrew: context.mcp } });
    const json = await readFile(settings, 'utf8');
    expect(JSON.parse(json)).toMatchObject({
      modelProvider: 'gemini',
      agentMode: '',
      toolPermission: 'request-review',
      permissions: {
        allow: ['mcp(pitchcrew/*)'],
        deny: expect.arrayContaining([
          'command(*)',
          'read_file(*)',
          'write_file(*)',
          'read_url(*)',
        ]),
      },
    });
    expect([json, mcp, stdin, ...args].join('')).not.toContain('fictional-secret');
    expect(stdin).not.toContain(context.card.description);
    expect(stdin).toContain("You are Pitchcrew's reviewer");
    return paths.size === 2
      ? 'malformed'
      : JSON.stringify({
          role: 'reviewer',
          passed: false,
          feedback: ['Check the fictional date.'],
        });
  });
  await expect(antigravityCli.run(context)).resolves.toMatchObject({
    role: 'reviewer',
    passed: false,
  });
  expect(paths.size).toBe(4);
  for (const path of paths) await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readdir(context.directory)).toEqual(['AGENTS.md']);
});

it('keeps extraction free of MCP, profile and chat history and removes files after failure', async () => {
  const context = await contextFor('antigravity-cli');
  vi.mocked(runCliText).mockImplementationOnce(async (_, args, session, stdin, _extract, env) => {
    expect(args).toContain('--agent');
    expect(args).not.toContain('--resume');
    expect(stdin).toContain('Fictional posting');
    expect(stdin).not.toContain('Fictional Candidate');
    expect(await readdir(join(session.directory, '.agents'))).toEqual(['agents']);
    const settings = JSON.parse(await readFile(args[args.indexOf('--settings') + 1]!, 'utf8'));
    expect(settings.permissions.allow).toEqual([]);
    const environment = runtimeEnvironment(session, env);
    expect(environment.PITCHCREW_RUN_TOKEN).toBeUndefined();
    expect(environment.PITCHCREW_DAEMON_URL).toBeUndefined();
    throw new Error('Fixture launch failed');
  });
  await expect(
    antigravityCli.chat({
      ...context,
      purpose: 'source-extraction',
      sourceText: 'Fictional posting',
      messages: [],
      session: { id: 'prior-chat', directory: native },
    }),
  ).rejects.toThrow('Fixture launch failed');
  const call = vi.mocked(runCliText).mock.lastCall!;
  await expect(stat(call[2].directory)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(call[5]!.HOME!)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('keeps a native ADC sign-in accessible without copying it into the workspace', async () => {
  const context = await contextFor('antigravity-cli');
  const config = join(native, '.config');
  const adc = join(config, 'gcloud', 'application_default_credentials.json');
  await mkdir(join(config, 'gcloud'), { recursive: true });
  await writeFile(adc, 'fictional-credentials');
  vi.stubEnv('AGY_ADC_AUTH', 'true');
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', undefined);
  vi.stubEnv('APPDATA', config);
  vi.mocked(runCliText).mockImplementationOnce(async (_, args, session, stdin, _extract, env) => {
    expect(env?.GOOGLE_APPLICATION_CREDENTIALS).toBe(adc);
    expect(await readdir(env!.HOME!)).toEqual([]);
    expect([stdin, ...args].join('')).not.toContain(adc);
    expect(await readFile(args[args.indexOf('--settings') + 1]!, 'utf8')).not.toContain(
      'fictional-credentials',
    );
    return JSON.stringify({ role: 'scout', fit: 75, reasons: ['Fixture'] });
  });
  await expect(antigravityCli.run({ ...context, purpose: 'fit' })).resolves.toMatchObject({
    fit: 75,
  });
  expect(await readFile(adc, 'utf8')).toBe('fictional-credentials');
});

it('leaves CLOUDSDK_CONFIG intact when ADC uses a custom gcloud directory', async () => {
  const context = await contextFor('antigravity-cli');
  const config = join(native, '.config');
  const adc = join(config, 'gcloud', 'application_default_credentials.json');
  await mkdir(join(config, 'gcloud'), { recursive: true });
  await writeFile(adc, 'fictional-credentials');
  vi.stubEnv('AGY_ADC_AUTH', 'true');
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', undefined);
  vi.stubEnv('CLOUDSDK_CONFIG', join(native, 'custom-gcloud'));
  vi.stubEnv('APPDATA', config);
  vi.mocked(runCliText).mockImplementationOnce(
    async (_, _args, _session, _stdin, _extract, env) => {
      expect(env?.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
      return JSON.stringify({ role: 'scout', fit: 75, reasons: ['Fixture'] });
    },
  );
  await expect(antigravityCli.run({ ...context, purpose: 'fit' })).resolves.toMatchObject({
    fit: 75,
  });
});

it('isolates workflow runs even when purpose is omitted', async () => {
  const context = await contextFor('antigravity-cli');
  vi.mocked(detectCli).mockResolvedValueOnce({ ...installed, version: '1.5.29' });
  await expect(antigravityCli.run(context)).rejects.toThrow('1.5.30');
  expect(runCliText).not.toHaveBeenCalled();

  vi.mocked(runCliText).mockImplementationOnce(async (_, args, session, _stdin, _extract, env) => {
    expect(args).toContain('--agent');
    expect(session.directory).not.toBe(context.directory);
    expect(env?.HOME).not.toBe(native);
    return JSON.stringify({ role: 'scout', fit: 80, reasons: ['Fixture'] });
  });
  await expect(antigravityCli.run(context)).resolves.toMatchObject({ fit: 80 });
});

it('keeps ordinary chat available when the installed CLI cannot isolate a review', async () => {
  const context = await contextFor('antigravity-cli');
  vi.mocked(detectCli).mockResolvedValue({ ...installed, version: '1.5.29' });
  vi.mocked(runCliText).mockResolvedValueOnce(JSON.stringify({ reply: 'Chat reply' }));
  await expect(antigravityCli.chat({ ...context, messages: [] })).resolves.toMatchObject({
    reply: 'Chat reply',
  });
  const call = vi.mocked(runCliText).mock.lastCall!;
  expect(call[1]).not.toContain('--agent');
  expect(call[2].directory).toBe(context.directory);
  expect(call[5]).not.toHaveProperty('HOME');
});

it.each(['1.5.29', '1.5.30-beta', 'unknown', ''])(
  'refuses an unverified CLI (%s) before sending the prompt',
  async (version) => {
    const context = await contextFor('antigravity-cli');
    vi.mocked(detectCli).mockResolvedValueOnce({ ...installed, version });
    await expect(antigravityCli.run({ ...context, purpose: 'fit' })).rejects.toThrow('1.5.30');
    expect(runCliText).not.toHaveBeenCalled();
  },
);
