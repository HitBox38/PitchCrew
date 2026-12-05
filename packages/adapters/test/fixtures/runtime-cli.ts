import { readFile, stat, writeFile } from 'node:fs/promises';

import { roleResult } from './role-result.ts';

const [runtime, ...args] = process.argv.slice(2);
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (runtime === 'goose') {
  const promptPath = args[args.indexOf('--params') + 1].slice('pitchcrew_prompt='.length);
  prompt = JSON.parse('"' + (await readFile(promptPath, 'utf8')) + '"');
}
if (runtime === 'grok') prompt = await readFile(args[args.indexOf('--prompt-file') + 1], 'utf8');
if (runtime === 'agy') {
  if (args.includes('-p') || args.includes('--print') || args.includes('--prompt')) {
    process.stderr.write('Error: -p requires a prompt argument; use --input-format stream-json.');
    process.exit(2);
  }
  const modeIndex = args.indexOf('--mode');
  if (modeIndex >= 0 && !['accept-edits', 'auto', 'plan'].includes(args[modeIndex + 1] ?? '')) {
    process.stderr.write(`warning: unrecognized --mode value "${args[modeIndex + 1]}"`);
    process.exit(2);
  }
  const envelope = JSON.parse(prompt.trim()) as {
    event?: unknown;
    message?: { content?: unknown };
  };
  if (envelope.event !== 'user' || typeof envelope.message?.content !== 'string') {
    process.stderr.write('Error: expected stream-json user event on stdin.');
    process.exit(2);
  }
  prompt = envelope.message.content;
}
const environment = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      [
        'XDG_CONFIG_HOME',
        'XDG_DATA_HOME',
        'XDG_STATE_HOME',
        'XDG_CACHE_HOME',
        'COPILOT_HOME',
        'GOOSE_PATH_ROOT',
        'GOOSE_ADDITIONAL_CONFIG_FILES',
        'GOOSE_MODE',
        'GOOSE_SYSTEM_PROMPT_FILE_PATH',
        'GROK_HOME',
        'GROK_CONFIG',
        'GROK_CONFIG_PATH',
        'GROK_AGENT',
        'PI_CODING_AGENT_DIR',
        'PI_CODING_AGENT_SESSION_DIR',
        'PI_CONFIG_DIR',
        'OMP_PROFILE',
        'PI_PROFILE',
        'PI_OFFLINE',
        'OMP_MCP_REQUIRE_READY',
        'COPILOT_ALLOW_ALL',
        'GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS',
      ].includes(key) ||
      /^GROK_(CLAUDE|CURSOR)_(SKILLS|RULES|AGENTS|MCPS|HOOKS)_ENABLED$/.test(key) ||
      key.startsWith('HERMES_') ||
      key.startsWith('OPENCODE_') ||
      key.startsWith('PITCHCREW_'),
  ),
);
// Record the private MCP configuration file while the adapter still owns it.
const mcpConfigPath =
  runtime === 'copilot'
    ? args[args.indexOf('--additional-mcp-config') + 1]?.replace(/^@/, '')
    : runtime === 'agy'
      ? '.agents/mcp_config.json'
      : '';
const mcpConfig = mcpConfigPath
  ? {
      path: mcpConfigPath,
      mode: (await stat(mcpConfigPath)).mode & 0o777,
      content: JSON.parse(await readFile(mcpConfigPath, 'utf8')),
    }
  : undefined;
const settingsConfigPath =
  runtime === 'agy' && args.includes('--settings') ? args[args.indexOf('--settings') + 1] : '';
const settingsConfig = settingsConfigPath
  ? {
      path: settingsConfigPath,
      mode: (await stat(settingsConfigPath)).mode & 0o777,
      content: JSON.parse(await readFile(settingsConfigPath, 'utf8')),
    }
  : undefined;
await writeFile(
  'cli-request.json',
  JSON.stringify({ runtime, args, prompt, environment, mcpConfig, settingsConfig }),
);
const mode = process.env.PITCHCREW_FIXTURE_MODE;
// One failing native shell call in the runtime's own event shapes, whose command and output repeat
// the run token that every step must redact. It precedes the answer: Gemini, Grok and Goose
// restart their answer text at a tool call.
const failingCommand = (): Record<string, unknown>[] => {
  const token = process.env.PITCHCREW_RUN_TOKEN;
  const command = `echo ${token}`;
  const output = `rejected ${token}`;
  switch (runtime) {
    case 'agy':
      return [
        {
          event: 'step_update',
          step_update: {
            conversation_id: 'fictional-conversation',
            step_index: 1,
            state: 'ACTIVE',
            step_type: 'tool',
            tool_name: 'run_command',
            tool_info: { name: 'run_command', parameters: { CommandLine: command } },
          },
        },
        {
          event: 'step_update',
          step_update: {
            conversation_id: 'fictional-conversation',
            step_index: 1,
            state: 'DONE',
            step_type: 'tool',
            tool_name: 'run_command',
            tool_info: {
              name: 'run_command',
              parameters: { CommandLine: command },
              error: { type: 'shell_execute_error', message: output },
            },
          },
        },
      ];
    case 'copilot':
      return [
        {
          type: 'tool.execution_start',
          data: { toolCallId: 'toolu_1', toolName: 'bash', arguments: { command } },
        },
        {
          type: 'tool.execution_complete',
          data: {
            toolCallId: 'toolu_1',
            success: false,
            error: { message: output, code: 'failure' },
            shellExecution: { exitCode: 1 },
          },
        },
      ];
    case 'goose':
      return [
        {
          type: 'message',
          message: {
            role: 'assistant',
            content: [
              {
                type: 'toolRequest',
                id: 'call_1',
                toolCall: { status: 'success', value: { name: 'shell', arguments: { command } } },
              },
            ],
          },
        },
        {
          type: 'message',
          message: {
            role: 'user',
            content: [
              {
                type: 'toolResponse',
                id: 'call_1',
                toolResult: {
                  status: 'success',
                  value: { content: [{ type: 'text', text: output }], isError: true },
                },
              },
            ],
          },
        },
      ];
    case 'grok':
      return [
        {
          type: 'tool_call',
          toolCallId: 'call_1',
          title: 'Run command',
          kind: 'execute',
          status: 'in_progress',
          rawInput: { command },
        },
        {
          type: 'tool_call_update',
          toolCallId: 'call_1',
          status: 'failed',
          content: [{ type: 'content', content: { type: 'text', text: output } }],
        },
      ];
    case 'pi':
    case 'omp':
      return [
        { type: 'tool_execution_start', toolCallId: 'call_1', toolName: 'bash', args: { command } },
        {
          type: 'tool_execution_end',
          toolCallId: 'call_1',
          toolName: 'bash',
          result: {
            content: [{ type: 'text', text: `${output}\n\nCommand exited with code 2` }],
            details: {},
          },
          isError: true,
        },
      ];
    case 'hermes':
      return [
        { type: 'tool_use', name: 'terminal', input: { command } },
        {
          type: 'tool_result',
          name: 'terminal',
          output: JSON.stringify({ output, exit_code: 1, error: null }),
          is_error: true,
        },
      ];
    default:
      // OpenCode reports a call once, when it has finished.
      return [
        {
          type: 'tool_use',
          part: {
            type: 'tool',
            callID: 'call_1',
            tool: 'bash',
            state: { status: 'completed', input: { command }, output, metadata: { exit: 1 } },
          },
        },
      ];
  }
};
if (mode === 'wait') {
  setInterval(() => {}, 1000);
} else if (mode === 'fail') {
  process.stderr.write('Fixture sign-in failed.');
  process.exitCode = 1;
} else {
  const text = roleResult(prompt, mode);
  const emit = (event: Record<string, unknown>) =>
    process.stdout.write(JSON.stringify(event) + '\n');
  process.stdout.write('CLI startup message\n');
  if (mode === 'tool-calls') for (const event of failingCommand()) emit(event);
  if (runtime === 'pi' || runtime === 'omp') {
    emit({
      type: 'message_update',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'Ignore this partial answer.' }],
      },
    });
    emit({
      type: 'message_end',
      message: {
        role: 'assistant',
        stopReason: 'toolUse',
        content: [{ type: 'text', text: 'Checking the board.' }],
      },
    });
    emit({
      type: 'tool_execution_end',
      result: { content: [{ type: 'text', text: 'Ignore me.' }] },
    });
    const answer = {
      role: 'assistant',
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 'Ignore me.' },
        { type: 'text', text },
      ],
    };
    emit({ type: 'message_end', message: answer });
    if (mode === 'missing-terminal') process.exit(0);
    const final = Buffer.from(
      JSON.stringify({
        type: 'agent_end',
        messages:
          mode === 'empty-terminal'
            ? []
            : [
                { role: 'user', content: 'Ignore me.' },
                {
                  ...answer,
                  stopReason:
                    mode === 'terminal-error' ? 'error' : mode === 'truncated' ? 'length' : 'stop',
                },
              ],
      }),
    );
    const split = final.indexOf(Buffer.from('é')) + 1;
    if (split > 0) {
      process.stdout.write(final.subarray(0, split));
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.stdout.write(final.subarray(split));
    } else process.stdout.write(final);
    if (mode === 'late-error') {
      process.stdout.write('\n');
      emit({ type: 'error', message: 'Fixture late failure.' });
    }
  } else if (runtime === 'hermes') {
    emit({ type: 'system', subtype: 'init', session_id: 'fictional-session' });
    emit({ type: 'text', text: 'Checking the board.' });
    emit({ type: 'tool_use', name: 'mcp_pitchcrew_pitchcrew_get_card', input: {} });
    emit({ type: 'tool_result', name: 'mcp_pitchcrew_pitchcrew_get_card', output: 'Ignore me.' });
    emit({ type: 'text', text: text.slice(0, 12) });
    emit({ type: 'text', text: text.slice(12) });
    if (mode === 'missing-terminal') process.exit(0);
    process.stdout.write(
      JSON.stringify({
        type: 'result',
        exit_code: mode === 'terminal-error' ? 1 : 0,
        text: mode === 'empty-terminal' ? '' : text,
      }),
    );
    if (mode === 'late-error') {
      process.stdout.write('\n');
      emit({ type: 'error', error: 'Fixture late failure.' });
    }
  } else if (runtime === 'grok') {
    emit({ type: 'text', data: 'Checking the board.' });
    emit({ type: 'tool_call', toolName: 'pitchcrew__pitchcrew_get_card' });
    emit({ type: 'thought', data: 'Ignore me.' });
    emit({ type: 'tool_call_update', rawOutput: 'Ignore me.' });
    emit({ type: 'text', data: text.slice(0, 12) });
    const delta = Buffer.from(JSON.stringify({ type: 'text', data: text.slice(12) }) + '\n');
    const split = delta.indexOf(Buffer.from('é')) + 1;
    if (split > 0) {
      process.stdout.write(delta.subarray(0, split));
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.stdout.write(delta.subarray(split));
    } else process.stdout.write(delta);
    if (mode === 'missing-terminal') process.exit(0);
    if (mode === 'max-turns') emit({ type: 'max_turns_reached' });
    process.stdout.write(
      JSON.stringify({
        type: 'end',
        stopReason: mode === 'terminal-error' ? 'max_tokens' : 'end_turn',
      }),
    );
    if (mode === 'late-error') {
      process.stdout.write('\n');
      emit({ type: 'error', message: 'Fixture late failure.' });
    }
  } else if (runtime === 'agy') {
    emit({
      event: 'init',
      conversation_id: 'fictional-conversation',
      init: { cwd: process.cwd(), tools: ['call_mcp_tool'], permission_mode: 'request-review' },
    });
    emit({
      event: 'step_update',
      step_update: {
        conversation_id: 'fictional-conversation',
        step_index: 0,
        state: 'DONE',
        step_type: 'user_input',
      },
    });
    emit({
      event: 'step_update',
      step_update: {
        conversation_id: 'fictional-conversation',
        step_index: 1,
        state: 'DONE',
        step_type: 'agent_response',
        text_delta: 'Checking the board.',
      },
    });
    emit({
      event: 'step_update',
      step_update: {
        conversation_id: 'fictional-conversation',
        step_index: 2,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'mcp_pitchcrew_pitchcrew_get_card',
        tool_info: { name: 'mcp_pitchcrew_pitchcrew_get_card', output: 'Ignore me.' },
      },
    });
    const first = Buffer.from(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'fictional-conversation',
          step_index: 3,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: '```json\n' + text.slice(0, 12),
        },
      }) + '\n',
    );
    process.stdout.write(first.subarray(0, 23));
    process.stdout.write(first.subarray(23));
    const second = Buffer.from(
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'fictional-conversation',
          step_index: 3,
          state: 'DONE',
          step_type: 'agent_response',
          text_delta: text.slice(12) + '\n```',
        },
      }) + '\n',
    );
    const split = second.indexOf(Buffer.from('é')) + 1;
    if (split > 0) {
      process.stdout.write(second.subarray(0, split));
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.stdout.write(second.subarray(split));
    } else process.stdout.write(second);
    if (mode === 'missing-terminal') process.exit(0);
    process.stdout.write(
      JSON.stringify({
        event: 'result',
        result:
          mode === 'terminal-error'
            ? {
                conversation_id: 'fictional-conversation',
                status: 'ERROR',
                response: '',
                error: 'Fixture terminal failure.',
              }
            : {
                conversation_id: 'fictional-conversation',
                status: 'SUCCESS',
                response: '```json\n' + text + '\n```',
              },
      }),
    );
  } else if (runtime === 'goose') {
    emit({
      type: 'message',
      message: { role: 'user', content: [{ type: 'text', text: 'Ignore me.' }] },
    });
    emit({
      type: 'message',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Checking the board.' }] },
    });
    emit({
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolRequest', toolCall: { name: 'pitchcrew_get_card' } }],
      },
    });
    emit({
      type: 'message',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Ignore me.' },
          { type: 'text', text: text.slice(0, 12) },
        ],
      },
    });
    emit({
      type: 'message',
      message: { role: 'assistant', content: [{ type: 'text', text: text.slice(12) }] },
    });
    if (mode === 'missing-terminal') process.exit(0);
    emit({ type: 'complete', total_tokens: 0 });
    if (mode === 'terminal-error') emit({ type: 'error', error: 'Fixture terminal failure.' });
  } else if (runtime === 'copilot') {
    emit({ type: 'assistant.message_delta', data: { deltaContent: 'Ignore me.' } });
    emit({ type: 'tool.execution_complete', data: { result: 'Ignore me.' } });
    process.stdout.write(JSON.stringify({ type: 'assistant.message', data: { content: text } }));
  } else {
    emit({ type: 'step_start', part: { type: 'step-start' } });
    emit({ type: 'tool_use', part: { type: 'tool', output: 'Ignore me.' } });
    emit({ type: 'text', part: { type: 'text', text: 'Checking the board.' } });
    // A complete event without a trailing newline must still be parsed.
    process.stdout.write(JSON.stringify({ type: 'text', part: { type: 'text', text } }));
  }
}
