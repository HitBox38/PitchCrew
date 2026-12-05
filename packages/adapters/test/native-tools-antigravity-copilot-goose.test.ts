import type { ActivityToolKind, ChatContext, RuntimeActivity, RuntimeId } from '@pitchcrew/core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type {
  NativeToolEvent,
  NativeToolFinish,
  NativeToolParser,
  NativeToolStart,
} from '../src/activity/native-tools.ts';
import { antigravityCliTools } from '../src/antigravity-cli/tools.ts';
import { copilotCliTools } from '../src/copilot-cli/tools.ts';
import { gooseTools } from '../src/goose/tools.ts';
import { chatEventStream } from '../src/streaming.ts';

type Event = Record<string, unknown>;
interface Case {
  name: string;
  events: Event[];
  /** What the runtime's parser normalizes the events to. */
  parsed: NativeToolEvent[];
  /** The tool steps a chat turn shows for them. */
  rows: RuntimeActivity[];
}

const cwd = join(tmpdir(), 'fictional-run');
const relativePlanPath = join('notes', 'plan.md');
const planPath = join(cwd, relativePlanPath);

const parse = (parser: NativeToolParser, events: Event[]) => {
  const read = parser({ cwd });
  return events.flatMap((event) => read(event));
};

const steps = (runtime: RuntimeId, events: Event[], secrets: string[] = []) => {
  const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
  const context = {
    role: { runtime },
    messages: [],
    directory: cwd,
    signal: new AbortController().signal,
    onActivity,
  } as unknown as ChatContext;
  const stream = chatEventStream(context, secrets);
  for (const event of events) stream.event(event);
  stream.finish();
  return onActivity.mock.calls.map(([entry]) => entry).filter((entry) => entry.kind === 'tool');
};

const start = (
  callId: string,
  kind: ActivityToolKind,
  more: Partial<NativeToolStart> = {},
): NativeToolEvent => ({ phase: 'start', callId, kind, ...more });
const finish = (
  callId: string,
  failed: boolean,
  more: Partial<NativeToolFinish> = {},
): NativeToolEvent => ({ phase: 'finish', callId, failed, ...more });
/** A tool step as the chat shows it; `id` follows the `native-` prefix. */
const row = (
  id: string,
  tool: ActivityToolKind,
  label: string,
  status: RuntimeActivity['status'],
  more: Partial<RuntimeActivity> = {},
): RuntimeActivity => ({ id: `native-${id}`, kind: 'tool', tool, label, status, ...more });

const validationError =
  'MCP error -32602: Input validation error: Invalid arguments for tool pitchcrew_get_card: expected string';
const rejectedCard = {
  error: validationError,
  failure: { reason: 'invalid_input' as const, tool: 'pitchcrew_get_card' },
};

const agyStep = (
  index: number,
  state: 'ACTIVE' | 'DONE',
  name: string,
  parameters: Event = {},
  more: Event = {},
) => ({
  event: 'step_update',
  step_update: {
    conversation_id: 'fictional-conversation',
    step_index: index,
    state,
    step_type: 'tool',
    tool_name: name,
    tool_info: { name, parameters, ...more },
  },
});
const notRegistered = 'Tool "run_command" not found.';
const missingCardId = "params must have required property 'cardId'";
const deniedByPolicy = 'Tool execution denied by policy.';
const jobPage = 'https://jobs.example.com/roles/42';

const antigravityCases: Case[] = [
  {
    name: 'a built-in command failure shows its readable reason',
    events: [
      agyStep(1, 'ACTIVE', 'run_command', { CommandLine: 'git status --short\ngit diff' }),
      agyStep(
        1,
        'DONE',
        'run_command',
        { CommandLine: 'git status --short\ngit diff' },
        { error: { type: 'tool_not_found', message: notRegistered } },
      ),
    ],
    parsed: [
      start('1', 'command', { detail: 'git status --short' }),
      finish('1', true, { reason: notRegistered, failure: 'not_found', preGateway: true }),
    ],
    rows: [
      row('1', 'command', 'Running command', 'running', { detail: 'git status --short' }),
      row('1', 'command', 'Command failed', 'failed', {
        detail: 'git status --short',
        error: notRegistered,
        failure: { reason: 'not_found' },
      }),
    ],
  },
  {
    name: 'a single DONE step emits both start and finish with workspace-relative paths',
    events: [
      agyStep(2, 'DONE', 'read_file', { Path: planPath }, { output: 'PRIVATE_ARG' }),
      agyStep(
        3,
        'DONE',
        'update_steps',
        {
          steps: [
            { title: 'PRIVATE_ARG', status: 'done' },
            { title: 'PRIVATE_ARG', status: 'in_progress' },
            { title: 'PRIVATE_ARG', status: 'pending' },
          ],
        },
        { output: 'OK' },
      ),
    ],
    parsed: [
      start('2', 'read', { detail: relativePlanPath }),
      finish('2', false),
      start('3', 'todo', { detail: '1/3 done' }),
      finish('3', false),
    ],
    rows: [
      row('2', 'read', 'Reading file', 'running', { detail: relativePlanPath }),
      row('2', 'read', 'Read file', 'completed', { detail: relativePlanPath }),
      row('3', 'todo', 'Updating plan', 'running', { detail: '1/3 done' }),
      row('3', 'todo', 'Updated plan', 'completed', { detail: '1/3 done' }),
    ],
  },
  {
    name: "a policy denial shows the page's address without its query",
    events: [
      agyStep(4, 'ACTIVE', 'read_url_content', { Url: `${jobPage}?ref=PRIVATE_ARG` }),
      agyStep(
        4,
        'DONE',
        'read_url_content',
        { Url: `${jobPage}?ref=PRIVATE_ARG` },
        { error: { type: 'permission_denied', message: deniedByPolicy } },
      ),
    ],
    parsed: [
      start('4', 'fetch', { detail: jobPage }),
      finish('4', true, { reason: deniedByPolicy, failure: 'not_allowed', preGateway: true }),
    ],
    rows: [
      row('4', 'fetch', 'Fetching page', 'running', { detail: jobPage }),
      row('4', 'fetch', "Couldn't fetch page", 'failed', {
        detail: jobPage,
        error: deniedByPolicy,
        failure: { reason: 'not_allowed' },
      }),
    ],
  },
  {
    name: 'eager and lazy Pitchcrew MCP calls answered by the daemon are left to the gateway',
    events: [
      agyStep(5, 'ACTIVE', 'mcp_pitchcrew_pitchcrew_get_card', { cardId: 'PRIVATE_ARG' }),
      agyStep(
        5,
        'DONE',
        'mcp_pitchcrew_pitchcrew_get_card',
        { cardId: 'PRIVATE_ARG' },
        { error: { type: 'mcp_error', message: 'Card PRIVATE_ARG was not found.' } },
      ),
      agyStep(6, 'ACTIVE', 'call_mcp_tool', {
        ServerName: 'pitchcrew',
        ToolName: 'github_read_file',
        Arguments: { path: 'PRIVATE_ARG' },
      }),
      agyStep(
        6,
        'DONE',
        'call_mcp_tool',
        { ServerName: 'pitchcrew', ToolName: 'github_read_file' },
        { output: 'PRIVATE_ARG' },
      ),
    ],
    parsed: [
      start('5', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      finish('5', true, { failure: 'tool_error', preGateway: false }),
      start('6', 'mcp', { pitchcrew: 'github_read_file' }),
      finish('6', false),
    ],
    rows: [],
  },
  {
    name: 'a Pitchcrew call Antigravity refused before sending it shows once',
    events: [
      agyStep(7, 'ACTIVE', 'mcp_pitchcrew_pitchcrew_get_card'),
      agyStep(
        7,
        'DONE',
        'mcp_pitchcrew_pitchcrew_get_card',
        {},
        { error: { type: 'invalid_arguments', message: missingCardId } },
      ),
    ],
    parsed: [
      start('7', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      finish('7', true, { reason: missingCardId, failure: 'invalid_input', preGateway: true }),
    ],
    rows: [
      row('7', 'read', "Couldn't read job details", 'failed', {
        error: missingCardId,
        failure: { reason: 'invalid_input', tool: 'pitchcrew_get_card' },
      }),
    ],
  },
  {
    name: 'a lazy Pitchcrew call that timed out before the daemon shows once',
    events: [
      agyStep(8, 'ACTIVE', 'call_mcp_tool', {
        ServerName: 'pitchcrew',
        ToolName: 'gmail_search_messages',
        Arguments: { query: 'PRIVATE_ARG' },
      }),
      agyStep(
        8,
        'DONE',
        'call_mcp_tool',
        { ServerName: 'pitchcrew', ToolName: 'gmail_search_messages' },
        { error: { type: 'mcp_error', message: 'MCP error -32001: Request timed out' } },
      ),
    ],
    parsed: [
      start('8', 'mcp', { pitchcrew: 'gmail_search_messages' }),
      finish('8', true, { failure: 'timeout', preGateway: true }),
    ],
    rows: [
      row('8', 'mcp', "Couldn't read connected sources", 'failed', {
        error: 'The tool did not finish in time.',
        failure: { reason: 'timeout', tool: 'gmail_search_messages' },
      }),
    ],
  },
  {
    name: "another server's MCP call shows only its server and tool names",
    events: [
      agyStep(9, 'ACTIVE', 'call_mcp_tool', {
        ServerName: 'notes',
        ToolName: 'lookup',
        Arguments: { query: 'PRIVATE_ARG' },
      }),
      agyStep(
        9,
        'DONE',
        'call_mcp_tool',
        { ServerName: 'notes', ToolName: 'lookup' },
        { error: { type: 'mcp_error', message: 'Notes service unavailable' } },
      ),
    ],
    parsed: [
      start('9', 'mcp', { detail: 'notes_lookup' }),
      finish('9', true, { reason: 'Notes service unavailable' }),
    ],
    rows: [
      row('9', 'mcp', 'Calling tool', 'running', { detail: 'notes_lookup' }),
      row('9', 'mcp', 'Tool call failed', 'failed', {
        detail: 'notes_lookup',
        error: 'Notes service unavailable',
        failure: { reason: 'unavailable' },
      }),
    ],
  },
];

const copilot = (type: string, data: Event, envelope: Event = {}) => ({
  type,
  id: `event-${String(data.toolCallId ?? data.messageId)}`,
  timestamp: '2026-11-17T10:00:00.000Z',
  parentId: null,
  ...envelope,
  data,
});
const copilotStart = (toolCallId: string, toolName: string, args: Event, more: Event = {}) =>
  copilot('tool.execution_start', { toolCallId, toolName, arguments: args, ...more });
const copilotDone = (toolCallId: string, success: boolean, more: Event = {}) =>
  copilot('tool.execution_complete', { toolCallId, success, ...more });
const copilotCard = (toolCallId: string) =>
  copilotStart(
    toolCallId,
    'pitchcrew-pitchcrew_get_card',
    { cardId: 'PRIVATE_ARG' },
    { mcpServerName: 'pitchcrew', mcpToolName: 'pitchcrew_get_card' },
  );
const missingScript = 'npm ERR! Missing script: "test"';
const permissionDenied = 'Permission denied and could not request permission from user';

const copilotCases: Case[] = [
  {
    name: 'a failed command shows its exit code and why',
    events: [
      copilotStart(
        'toolu_01',
        'bash',
        { command: 'npm test', description: 'Run the tests' },
        { toolTitle: 'Running command' },
      ),
      copilotDone('toolu_01', false, {
        error: { message: missingScript, code: 'failure' },
        shellExecution: { exitCode: 1 },
      }),
    ],
    parsed: [
      start('toolu_01', 'command', { detail: 'npm test' }),
      finish('toolu_01', true, { reason: `Exit code 1: ${missingScript}`, failure: 'tool_error' }),
    ],
    rows: [
      row('toolu_01', 'command', 'Running command', 'running', { detail: 'npm test' }),
      row('toolu_01', 'command', 'Command failed', 'failed', {
        detail: 'npm test',
        error: `Exit code 1: ${missingScript}`,
        failure: { reason: 'tool_error' },
      }),
    ],
  },
  {
    name: 'a non-zero exit fails the call even when Copilot reports success',
    events: [
      copilotStart('toolu_02', 'bash', { command: 'ls missing' }),
      copilotDone('toolu_02', true, {
        shellExecution: { exitCode: 2 },
        result: {
          content:
            'ls: missing: No such file or directory\n<shellId: 0 completed with exit code 2>',
        },
      }),
    ],
    parsed: [
      start('toolu_02', 'command', { detail: 'ls missing' }),
      finish('toolu_02', true, {
        reason: 'Exit code 2: ls: missing: No such file or directory',
        failure: 'tool_error',
      }),
    ],
    rows: [
      row('toolu_02', 'command', 'Running command', 'running', { detail: 'ls missing' }),
      row('toolu_02', 'command', 'Command failed', 'failed', {
        detail: 'ls missing',
        error: 'Exit code 2: ls: missing: No such file or directory',
        failure: { reason: 'tool_error' },
      }),
    ],
  },
  {
    name: 'a file read completes with its path from the run folder',
    events: [
      copilotStart('toolu_03', 'view', { path: planPath }),
      copilotDone('toolu_03', true, { result: { content: 'PRIVATE_ARG' } }),
    ],
    parsed: [start('toolu_03', 'read', { detail: relativePlanPath }), finish('toolu_03', false)],
    rows: [
      row('toolu_03', 'read', 'Reading file', 'running', { detail: relativePlanPath }),
      row('toolu_03', 'read', 'Read file', 'completed', { detail: relativePlanPath }),
    ],
  },
  {
    name: 'Pitchcrew and connector calls the daemon answered are left to the gateway',
    events: [
      copilotCard('toolu_04'),
      copilotDone('toolu_04', false, { error: { message: 'Card PRIVATE_ARG was not found.' } }),
      // An older event: a display name in mcpServerName, the configured key beside it.
      copilotStart(
        'toolu_05',
        'pitchcrew-github_read_file',
        { path: 'PRIVATE_ARG' },
        { mcpConfigServerName: 'pitchcrew', mcpServerName: 'Pitchcrew tools' },
      ),
      copilotDone('toolu_05', true, { result: { content: 'PRIVATE_ARG' } }),
    ],
    parsed: [
      start('toolu_04', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      finish('toolu_04', true, { reason: 'Card PRIVATE_ARG was not found.' }),
      start('toolu_05', 'mcp', { pitchcrew: 'github_read_file' }),
      finish('toolu_05', false),
    ],
    rows: [],
  },
  {
    name: 'a Pitchcrew call the MCP server rejected shows once',
    events: [
      copilotCard('toolu_06'),
      copilotDone('toolu_06', false, { error: { message: validationError } }),
    ],
    parsed: [
      start('toolu_06', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      finish('toolu_06', true, { reason: validationError }),
    ],
    rows: [row('toolu_06', 'read', "Couldn't read job details", 'failed', rejectedCard)],
  },
  {
    name: 'calls refused before they started are described from their request',
    events: [
      copilot('assistant.message', {
        messageId: 'message-1',
        content: '',
        toolRequests: [
          { toolCallId: 'toolu_07', name: 'bash', arguments: { command: 'rm -rf build' } },
          {
            toolCallId: 'toolu_08',
            name: 'pitchcrew-pitchcrew_export_packet',
            mcpServerName: 'pitchcrew',
            mcpToolName: 'pitchcrew_export_packet',
            arguments: { cardId: 'PRIVATE_ARG' },
          },
        ],
      }),
      copilotDone('toolu_07', false, { error: { message: permissionDenied } }),
      copilotDone('toolu_08', false, { error: { message: permissionDenied } }),
    ],
    parsed: [
      finish('toolu_07', true, {
        reason: permissionDenied,
        kind: 'command',
        detail: 'rm -rf build',
        preGateway: true,
      }),
      finish('toolu_08', true, {
        reason: permissionDenied,
        kind: 'mcp',
        pitchcrew: 'pitchcrew_export_packet',
        preGateway: true,
      }),
    ],
    rows: [
      row('toolu_07', 'command', 'Command failed', 'failed', {
        detail: 'rm -rf build',
        error: permissionDenied,
        failure: { reason: 'not_allowed' },
      }),
      row('toolu_08', 'edit', "Couldn't export approved packet", 'failed', {
        error: permissionDenied,
        failure: { reason: 'not_allowed', tool: 'pitchcrew_export_packet' },
      }),
    ],
  },
  {
    name: "a sub-agent's tool calls are not this turn's steps",
    events: [
      copilot(
        'tool.execution_start',
        { toolCallId: 'toolu_09', toolName: 'view', arguments: { path: 'README.md' } },
        { agentId: 'agent-1' },
      ),
      copilot(
        'tool.execution_complete',
        { toolCallId: 'toolu_09', success: false, error: { message: 'PRIVATE_ARG' } },
        { agentId: 'agent-1' },
      ),
      copilotStart('toolu_10', 'bash', { command: 'ls' }, { parentToolCallId: 'toolu_task' }),
    ],
    parsed: [],
    rows: [],
  },
];

const gooseMessage = (role: 'assistant' | 'user', content: Event[]) => ({
  type: 'message',
  message: { id: `message-${role}`, role, created: 1763373600, content },
});
const toolRequest = (id: string, name: string, args: Event = {}) => ({
  type: 'toolRequest',
  id,
  toolCall: { status: 'success', value: { name, arguments: args } },
});
const toolResponse = (id: string, toolResult: Event) => ({ type: 'toolResponse', id, toolResult });
const toolResult = (text: string, isError = false) => ({
  status: 'success',
  value: { content: [{ type: 'text', text }], isError },
});
/** Goose 1.59's errors for arguments it could not parse. Both quote what the model sent. */
const notAnObject =
  '-32602: Tool arguments for pitchcrew__pitchcrew_computer_request (id call_6) must be a JSON object, got an array. Raw arguments: \'[{"text":"PRIVATE_ARG"}]\'';
const cutOff =
  '-32602: The model produced malformed tool arguments. Try resending your message or breaking the task into smaller steps.\nReceived 31 characters; cut off at: …"text":"PRIVATE_ARG';
const unparsedRequest = (id: string, error: string) => ({
  type: 'toolRequest',
  id,
  toolCall: { status: 'error', error },
  _meta: { 'goose.toolCall.providerIndex': 0 },
});
/** Goose answers such a call itself, repeating its error to the model. */
const unparsedAnswer = (id: string, error: string) =>
  toolResponse(id, {
    status: 'success',
    value: {
      resultType: 'complete',
      content: [
        {
          type: 'text',
          text: `The tool call could not be parsed: -32603: ${error}. Correct the arguments and try again.`,
        },
      ],
      isError: true,
    },
  });
const unparsedRows = (id: string) => [
  row(id, 'other', 'Using tool', 'running'),
  row(id, 'other', 'Tool failed', 'failed', {
    error: 'The tool rejected the arguments it was given.',
    failure: { reason: 'invalid_input' },
  }),
];

const gooseCases: Case[] = [
  {
    name: 'an unknown tool fails with its readable reason',
    events: [
      gooseMessage('assistant', [toolRequest('call_1', 'shell', { command: 'ls' })]),
      gooseMessage('user', [
        toolResponse('call_1', {
          status: 'error',
          error: "-32002: Tool 'shell' not found. Available tools: [pitchcrew__pitchcrew_get_card]",
        }),
      ]),
    ],
    parsed: [
      start('call_1', 'command', { detail: 'ls' }),
      finish('call_1', true, {
        reason: "Tool 'shell' not found.",
        failure: 'not_found',
        preGateway: true,
      }),
    ],
    rows: [
      row('call_1', 'command', 'Running command', 'running', { detail: 'ls' }),
      row('call_1', 'command', 'Command failed', 'failed', {
        detail: 'ls',
        error: "Tool 'shell' not found.",
        failure: { reason: 'not_found' },
      }),
    ],
  },
  {
    name: 'Pitchcrew and connector calls the daemon answered are left to the gateway',
    events: [
      gooseMessage('assistant', [
        toolRequest('call_2', 'pitchcrew__pitchcrew_get_card', { cardId: 'PRIVATE_ARG' }),
        toolRequest('call_3', 'pitchcrew__github_read_file', { path: 'PRIVATE_ARG' }),
      ]),
      gooseMessage('user', [
        toolResponse('call_2', toolResult('Card PRIVATE_ARG was not found.', true)),
        toolResponse('call_3', toolResult('PRIVATE_ARG')),
      ]),
    ],
    parsed: [
      start('call_2', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      start('call_3', 'mcp', { pitchcrew: 'github_read_file' }),
      finish('call_2', true, { reason: 'Card PRIVATE_ARG was not found.' }),
      finish('call_3', false),
    ],
    rows: [],
  },
  {
    name: 'a Pitchcrew call Goose could not deliver shows once',
    events: [
      gooseMessage('assistant', [
        toolRequest('call_4', 'pitchcrew__gmail_search_messages', { query: 'PRIVATE_ARG' }),
      ]),
      gooseMessage('user', [
        toolResponse('call_4', { status: 'error', error: '-32603: Request timed out' }),
      ]),
    ],
    parsed: [
      start('call_4', 'mcp', { pitchcrew: 'gmail_search_messages' }),
      finish('call_4', true, { reason: 'Request timed out', preGateway: true }),
    ],
    rows: [
      row('call_4', 'mcp', "Couldn't read connected sources", 'failed', {
        error: 'Request timed out',
        failure: { reason: 'timeout', tool: 'gmail_search_messages' },
      }),
    ],
  },
  {
    name: 'a Pitchcrew call the MCP server rejected shows once',
    events: [
      gooseMessage('assistant', [toolRequest('call_5', 'pitchcrew__pitchcrew_get_card')]),
      gooseMessage('user', [toolResponse('call_5', toolResult(validationError, true))]),
    ],
    parsed: [
      start('call_5', 'mcp', { pitchcrew: 'pitchcrew_get_card' }),
      finish('call_5', true, { reason: validationError }),
    ],
    rows: [row('call_5', 'read', "Couldn't read job details", 'failed', rejectedCard)],
  },
  {
    name: 'a call whose arguments are not an object fails at once without the raw arguments',
    events: [
      gooseMessage('assistant', [unparsedRequest('call_6', notAnObject)]),
      gooseMessage('user', [unparsedAnswer('call_6', notAnObject)]),
    ],
    parsed: [start('call_6', 'other'), finish('call_6', true, { failure: 'invalid_input' })],
    rows: unparsedRows('call_6'),
  },
  {
    name: 'a call cut off mid-argument fails at once without the quoted tail',
    events: [
      gooseMessage('assistant', [unparsedRequest('call_8', cutOff)]),
      gooseMessage('user', [unparsedAnswer('call_8', cutOff)]),
    ],
    parsed: [start('call_8', 'other'), finish('call_8', true, { failure: 'invalid_input' })],
    rows: unparsedRows('call_8'),
  },
  {
    name: "another extension's tool shows only its names",
    events: [
      gooseMessage('assistant', [toolRequest('call_7', 'notes__lookup', { query: 'PRIVATE_ARG' })]),
      gooseMessage('user', [toolResponse('call_7', toolResult('PRIVATE_ARG'))]),
    ],
    parsed: [start('call_7', 'mcp', { detail: 'lookup (notes)' }), finish('call_7', false)],
    rows: [
      row('call_7', 'mcp', 'Calling tool', 'running', { detail: 'lookup (notes)' }),
      row('call_7', 'mcp', 'Called tool', 'completed', { detail: 'lookup (notes)' }),
    ],
  },
];

const runtimes: [RuntimeId, NativeToolParser, Case[]][] = [
  ['antigravity-cli', antigravityCliTools, antigravityCases],
  ['copilot-cli', copilotCliTools, copilotCases],
  ['goose', gooseTools, gooseCases],
];

describe.each(runtimes)('%s native tool calls', (runtime, parser, cases) => {
  it.each(cases)('$name', ({ events, parsed, rows }) => {
    expect(parse(parser, events)).toEqual(parsed);
    const shown = steps(runtime, events);
    expect(shown).toEqual(rows);
    expect(JSON.stringify(shown)).not.toContain('PRIVATE_ARG');
  });
});

it("removes the runtime's secret values from a step's detail", () => {
  const command = 'curl -H "X-Run: fictional-run-token-1234" https://jobs.example.com';
  const events = [copilotStart('toolu_20', 'bash', { command })];
  expect(steps('copilot-cli', events, ['fictional-run-token-1234'])).toEqual([
    row('toolu_20', 'command', 'Running command', 'running', {
      detail: 'curl -H "X-Run: [redacted]" https://jobs.example.com',
    }),
  ]);
});

it('tracks active Antigravity calls past 256 without re-emitting start on repeated ACTIVE updates', () => {
  const read = antigravityCliTools({ cwd });
  for (let i = 1; i <= 260; i++)
    expect(read(agyStep(i, 'ACTIVE', 'run_command', { CommandLine: `echo ${i}` }))).toHaveLength(1);
  // A repeated ACTIVE update for the latest call must not emit a duplicate start.
  expect(read(agyStep(260, 'ACTIVE', 'run_command', { CommandLine: 'echo 260' }))).toEqual([]);
  expect(read(agyStep(260, 'DONE', 'run_command', { CommandLine: 'echo 260' }))).toEqual([
    finish('260', false),
  ]);
});
