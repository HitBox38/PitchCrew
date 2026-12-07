import { afterEach, expect, it, vi } from 'vitest';
import { failureCategory } from '@pitchcrew/core/operational-logs';
import { beginAiRun } from '../../orchestrator/src/telemetry/ai.ts';
import { sanitizeAiObservation } from '@pitchcrew/core/telemetry-ai';
import { runAcpText } from '../src/acp.ts';
import { runCli, runCliText } from '../src/process.ts';
import { runtimeOutput } from '../src/process/runtime-output.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';
import { withRuntimeConnection } from '../src/process/runtime-connection.ts';

afterEach(cleanup);

it('warns once at 48 MB and leaves room to return a checkpoint before the hard limit', () => {
  const warn = vi.fn();
  const output = runtimeOutput(() => {}, warn);
  const line = JSON.stringify({ log: 'x'.repeat(1_000_000) }) + '\n';
  for (let i = 0; i < 47; i++) expect(output.write(line)).toBe(true);
  expect(warn).not.toHaveBeenCalled();
  for (let i = 47; i < 63; i++) expect(output.write(line)).toBe(true);
  expect(warn).toHaveBeenCalledOnce();
  expect(output.write(line)).toBe(false);
});

const outputFixture = `
  const [transport, mode] = process.argv.slice(1);
  const oversized = mode === 'oversized';
  const emit = (event) => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...event}) + '\\n');
  const writeOutput = () => {
    if (oversized) {
      process.stdout.write('é'.repeat(2_000_001));
    } else {
      const toolOutput = 'x'.repeat(1_000_000);
      for (let i = 0; i < 5; i++) emit({method: 'fixture/tool_output', result: toolOutput});
    }
  };
  if (transport === 'cli') {
    if (oversized) emit({reply: 'Fixture reply'});
    writeOutput();
    if (!oversized) emit({reply: 'Fixture reply'});
  } else {
    require('node:readline').createInterface({input: process.stdin}).on('line', line => {
      const { id } = JSON.parse(line);
      if (id === 1) emit({id, result: {protocolVersion: 1}});
      if (id === 2) emit({id, result: {sessionId: 'fixture-session'}});
      if (id === 3) {
        writeOutput();
        if (!oversized) {
          emit({method: 'session/update', params: {sessionId: 'fixture-session', update: {
            sessionUpdate: 'agent_message_chunk', content: {type: 'text', text: 'Fixture reply'}
          }}});
          emit({id, result: {stopReason: 'end_turn'}});
        }
      }
    });
  }
`;

const runOutputFixture = async (transport: 'cli' | 'acp', mode: 'long' | 'oversized') => {
  const context = await contextFor('kiro-cli');
  const args = ['--eval', outputFixture, transport, mode];
  return transport === 'cli'
    ? runCliText(process.execPath, args, context, '', (event) =>
        typeof event.reply === 'string' ? event.reply : null,
      )
    : runAcpText(process.execPath, args, context, '');
};

it.each(['cli', 'acp'] as const)(
  '%s completes a turn with more than 4 MB of tool output',
  async (transport) => {
    await expect(runOutputFixture(transport, 'long')).resolves.toBe('Fixture reply');
  },
);

it.each(['cli', 'acp'] as const)('%s rejects one overlong output record', async (transport) => {
  await expect(runOutputFixture(transport, 'oversized')).rejects.toThrow(
    'Runtime output exceeded its limit.',
  );
});

it.each(['cli', 'acp'] as const)(
  '%s redacts scoped secrets before truncating split stderr and preserves exit metadata',
  async (transport) => {
    const context = await contextFor('kiro-cli');
    vi.stubEnv('OPENAI_API_KEY', 'fictional-inherited-runtime-key');
    for (const secret of ['abc', 'fictional-private-key', 'long-private-key-'.repeat(700)]) {
      const script = `const key=process.env.KIRO_API_KEY; const mid=Math.floor(key.length/2); process.stderr.write('prefix '+key.slice(0,mid)); setTimeout(()=>{process.stderr.write('\\x1b[31m'+key.slice(mid)+' suffix inherited '+process.env.OPENAI_API_KEY);process.exit(7)},20)`;
      const error = await withRuntimeConnection('kiro-cli', { KIRO_API_KEY: secret }, () =>
        (transport === 'cli'
          ? runCliText(process.execPath, ['--eval', script], context, '', () => null)
          : runAcpText(process.execPath, ['--eval', script], context, '')
        ).catch((failure: unknown) => failure),
      );
      expect(error).toMatchObject({
        message: expect.stringContaining('prefix [redacted] suffix'),
        code: 'PITCHCREW_RUNTIME_EXIT',
        exitCode: 7,
      });
      expect((error as Error).stack).not.toContain(secret);
      expect((error as Error).message).toContain('inherited [redacted]');
      expect((error as Error).stack).not.toContain('fictional-inherited-runtime-key');
    }
  },
);

it('redacts a scoped credential in an ACP protocol error before the failure can be persisted', async () => {
  const context = await contextFor('kiro-cli');
  const script = `process.stdin.once('data',()=>{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:1,error:{code:-1,message:'Provider rejected '+process.env.KIRO_API_KEY}})+'\\n')})`;
  await expect(
    withRuntimeConnection('kiro-cli', { KIRO_API_KEY: 'fictional-protocol-secret' }, () =>
      runAcpText(process.execPath, ['--eval', script], context, ''),
    ),
  ).rejects.toThrow('Provider rejected [redacted]');
});

it.each([
  ['cli', 7],
  ['acp', 7],
  ['acp', 0],
] as const)(
  '%s preserves a real process exit (%i) through the AI boundary without private stderr',
  async (transport, exitCode) => {
    const context = await contextFor('kiro-cli');
    const observations: Array<Record<string, unknown>> = [];
    const ai = beginAiRun(
      { record: (_event, properties) => observations.push(properties) },
      'workflow',
    );
    const args = [
      '--eval',
      `process.stderr.write('private /profile.md token'); process.exit(${exitCode})`,
    ];
    let original: unknown;
    await expect(
      ai.observe(async () => {
        try {
          return await (transport === 'cli'
            ? runCliText(process.execPath, args, context, 'Fixture', () => null)
            : runAcpText(process.execPath, args, context, 'Fixture'));
        } catch (error) {
          original = error;
          throw error;
        }
      }, context.signal),
    ).rejects.toMatchObject({
      message: 'private /profile.md token',
      code: 'PITCHCREW_RUNTIME_EXIT',
      exitCode,
    });
    expect(failureCategory(original)).toBe('process_exit');
    ai.fail(original);
    ai.finish('failed');
    expect(observations).toHaveLength(2);
    for (const observation of observations) {
      expect(observation).toMatchObject({
        failure_category: 'process_exit',
        runtime_exit_code: exitCode,
      });
      expect(
        sanitizeAiObservation(observation.$ai_span_id ? '$ai_span' : '$ai_trace', observation),
      ).toEqual(observation);
    }
    expect(JSON.stringify(observations)).not.toMatch(/private|profile|token/);
  },
);

it.each(['', 'private invalid JSON', '{"role":"reviewer","passed":true,"feedback":[]}'])(
  'classifies invalid workflow output as validation while preserving the local error (%s)',
  async (output) => {
    const context = await contextFor('kiro-cli');
    const observations: Array<Record<string, unknown>> = [];
    const ai = beginAiRun(
      { record: (_event, properties) => observations.push(properties) },
      'workflow',
    );
    const line = JSON.stringify({ result: output }) + '\n';
    const error = await ai
      .observe(
        () =>
          runCli(
            process.execPath,
            ['--eval', `process.stdout.write(${JSON.stringify(line)})`],
            context,
            'Fixture',
            (event) => (typeof event.result === 'string' ? event.result : null),
          ),
        context.signal,
      )
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: expect.stringContaining('valid structured result') });
    expect(failureCategory(error)).toBe('validation');
    ai.fail(error);
    ai.finish('failed');
    expect(observations).toHaveLength(2);
    for (const observation of observations)
      expect(observation).toMatchObject({
        failure_category: 'validation',
        $ai_error: 'validation',
      });
    expect(JSON.stringify(observations)).not.toContain('private');
  },
);

it.skipIf(process.platform === 'win32').each(['cli', 'acp'] as const)(
  '%s retains a real termination signal without inventing an exit code',
  async (transport) => {
    const context = await contextFor('kiro-cli');
    const args = ['--eval', "process.kill(process.pid, 'SIGTERM')"];
    const observations: Array<Record<string, unknown>> = [];
    const ai = beginAiRun(
      { record: (_event, properties) => observations.push(properties) },
      'workflow',
    );
    await expect(
      ai.observe(
        () =>
          transport === 'cli'
            ? runCliText(process.execPath, args, context, 'Fixture', () => null)
            : runAcpText(process.execPath, args, context, 'Fixture'),
        context.signal,
      ),
    ).rejects.toMatchObject({
      code: 'PITCHCREW_RUNTIME_EXIT',
      exitCode: null,
      signal: 'SIGTERM',
    });
    ai.finish('failed');
    expect(observations).toHaveLength(2);
    for (const observation of observations) {
      expect(observation).toMatchObject({
        failure_category: 'process_exit',
        runtime_exit_signal: 'SIGTERM',
      });
      expect(observation).not.toHaveProperty('runtime_exit_code');
    }
  },
);
