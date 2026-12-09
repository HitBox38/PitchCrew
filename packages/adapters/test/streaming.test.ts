import {
  activityLimits,
  type ChatContext,
  type RuntimeActivity,
  type RuntimeId,
} from '@pitchcrew/core';
import { describe, expect, it, vi } from 'vitest';
import { activityStream } from '../src/activity/index.ts';
import { nativeToolParsers } from '../src/activity/parsers.ts';
import { chatEventStream, partialReply } from '../src/streaming.ts';

describe('structured reply previews', () => {
  it('decodes text at every split without exposing JSON or incomplete escapes', () => {
    const reply = 'Café\n"quoted" \\ slash / שלום 🚀';
    const raw = '```json\n' + JSON.stringify({ reply }) + '\n```';
    for (let end = 0; end <= raw.length; end++) {
      const text = partialReply(raw.slice(0, end));
      expect(reply.startsWith(text)).toBe(true);
      expect(text).not.toMatch(/[\uD800-\uDBFF]$/);
    }
    expect(partialReply(raw)).toBe(reply);
    expect(partialReply('{"reply":"hello \\uD83D')).toBe('hello ');
    expect(partialReply('{"reply":"hello \\uD83D\\uDE80"}')).toBe('hello 🚀');
    expect(partialReply('{"reply":"bad\\q')).toBe('');
    expect(partialReply('{"reply":"bad\n')).toBe('');
    expect(partialReply('{"role":"scout","reasons":["private"]}')).toBe('');
    expect(partialReply('Reasoning: {"reply":"private"}')).toBe('');
    expect(partialReply(JSON.stringify({ reply: 'x'.repeat(13000) }))).toHaveLength(12000);
  });
});

const cases: [RuntimeId, Record<string, unknown>[], Record<string, unknown>][] = [
  [
    'claude-code',
    [
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: '{"reply":"Hello' },
        },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ' world"}' } },
      },
    ],
    {
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'private' },
      },
    },
  ],
  [
    'codex',
    [
      { type: 'item.updated', item: { id: 'a', type: 'agent_message', text: '{"reply":"Hello' } },
      {
        type: 'item.completed',
        item: { id: 'a', type: 'agent_message', text: '{"reply":"Hello world"}' },
      },
    ],
    { type: 'item.completed', item: { type: 'reasoning', text: 'private' } },
  ],
  [
    'antigravity-cli',
    [
      {
        event: 'step_update',
        step_update: {
          step_type: 'agent_response',
          state: 'ACTIVE',
          text_delta: '{"reply":"Hello',
        },
      },
      {
        event: 'step_update',
        step_update: { step_type: 'agent_response', state: 'DONE', text_delta: ' world"}' },
      },
    ],
    { event: 'step_update', step_update: { step_type: 'user_input', state: 'DONE' } },
  ],
  [
    'copilot-cli',
    [
      { type: 'assistant.message_delta', data: { deltaContent: '{"reply":"Hello' } },
      { type: 'assistant.message_delta', data: { deltaContent: ' world"}' } },
    ],
    { type: 'assistant.reasoning_delta', data: { deltaContent: 'private' } },
  ],
  [
    'goose',
    [
      {
        type: 'message',
        message: { role: 'assistant', content: [{ type: 'text', text: '{"reply":"Hello' }] },
      },
      {
        type: 'message',
        message: { role: 'assistant', content: [{ type: 'text', text: ' world"}' }] },
      },
    ],
    { type: 'message', message: { role: 'tool', content: [{ type: 'text', text: 'private' }] } },
  ],
  [
    'grok',
    [
      { type: 'text', data: '{"reply":"Hello' },
      { type: 'text', data: ' world"}' },
    ],
    { type: 'thought', data: 'private' },
  ],
  [
    'pi',
    [
      {
        type: 'message_update',
        message: { role: 'assistant', content: [{ type: 'text', text: '{"reply":"Hello' }] },
      },
      {
        type: 'message_update',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: '{"reply":"Hello world"}' }],
        },
      },
    ],
    { type: 'tool_execution_end', result: { content: [{ type: 'text', text: 'private' }] } },
  ],
  [
    'opencode',
    [
      { type: 'text', part: { type: 'text', text: '{"reply":"Hello' } },
      { type: 'text', part: { type: 'text', text: '{"reply":"Hello world"}' } },
    ],
    { type: 'tool_result', part: { type: 'text', text: 'private' } },
  ],
];
it.each(cases)(
  '%s streams only assistant reply text and replaces final snapshots',
  (runtime, events, ignored) => {
    const onReply = vi.fn();
    const controller = new AbortController();
    const context = {
      role: { runtime },
      messages: [],
      signal: controller.signal,
      onReply,
    } as unknown as ChatContext;
    const stream = chatEventStream(context);
    stream.event(events[0]);
    expect(onReply).toHaveBeenLastCalledWith('Hello');
    stream.event(ignored);
    expect(onReply).toHaveBeenCalledOnce();
    stream.event(events[1]);
    expect(onReply).toHaveBeenLastCalledWith('Hello world');
    stream.replace('{"reply":"Hello world"}');
    expect(onReply).toHaveBeenCalledTimes(2);
    stream.replace('');
    expect(onReply).toHaveBeenLastCalledWith('');
    stream.event(events[0]);
    expect(onReply).toHaveBeenLastCalledWith('Hello');
    controller.abort();
    stream.event(events[1]);
    expect(onReply).toHaveBeenLastCalledWith('Hello');
  },
);

it('streams public commentary separately, holds JSON prefixes, and never exposes thinking or tool payloads', () => {
  const onActivity = vi.fn();
  const onReply = vi.fn();
  const controller = new AbortController();
  const stream = chatEventStream({
    role: { runtime: 'codex' },
    messages: [],
    signal: controller.signal,
    onActivity,
    onReply,
  } as unknown as ChatContext);
  stream.event({
    type: 'item.started',
    item: { id: 'r', type: 'reasoning', text: 'private reasoning' },
  });
  stream.event({
    type: 'item.completed',
    item: { id: 'c', type: 'agent_message', text: 'I’ll check your profile.' },
  });
  stream.event({
    type: 'item.started',
    item: { id: 't', type: 'mcp_tool_call', arguments: { secret: 'private secret' } },
  });
  stream.event({ type: 'item.completed', item: { id: 'a', type: 'agent_message', text: '{' } });
  stream.event({
    type: 'item.updated',
    item: { id: 'a', type: 'agent_message', text: '{"reply":"Hello' },
  });
  stream.event({
    type: 'item.completed',
    item: { id: 'a', type: 'agent_message', text: '{"reply":"Hello world"}' },
  });
  stream.finish();
  expect(onReply).toHaveBeenLastCalledWith('Hello world');
  expect(
    onActivity.mock.calls.map(([entry]) => entry).filter((entry) => entry.kind === 'commentary'),
  ).toEqual([
    expect.objectContaining({ text: 'I’ll check your profile.', status: 'running' }),
    expect.objectContaining({ text: 'I’ll check your profile.', status: 'completed' }),
  ]);
  expect(
    onActivity.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.kind === 'reasoning')
      .map((entry) => entry.text),
  ).toEqual(['private ', 'private reasoning']);
  expect(JSON.stringify(onActivity.mock.calls)).not.toMatch(/private secret|Hello world|"reply"/);
  expect(onActivity.mock.calls.some(([entry]) => entry.kind === 'reasoning')).toBe(true);
  controller.abort();
  const count = onActivity.mock.calls.length;
  stream.replace('Late commentary');
  expect(onActivity).toHaveBeenCalledTimes(count);
});

it('ignores nested runtime text and thinking in the parent activity', () => {
  const onActivity = vi.fn();
  const stream = chatEventStream({
    role: { runtime: 'claude-code' },
    messages: [],
    signal: new AbortController().signal,
    onActivity,
  } as unknown as ChatContext);
  stream.event({
    type: 'stream_event',
    parent_tool_use_id: 'child',
    event: {
      type: 'content_block_delta',
      delta: { type: 'thinking_delta', thinking: 'private child' },
    },
  });
  expect(onActivity).not.toHaveBeenCalled();
});

describe('reasoning that arrives in the same message as a call', () => {
  // Goose sends one assistant message with its thinking and the call it led to.
  const gooseTurn = () => {
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    const stream = chatEventStream({
      role: { runtime: 'goose' },
      directory: '/fixture-run',
      messages: [],
      signal: new AbortController().signal,
      onActivity,
    } as unknown as ChatContext);
    const sequence = () => onActivity.mock.calls.map(([entry]) => `${entry.id}:${entry.status}`);
    return { stream, onActivity, sequence };
  };
  const message = (role: string, content: unknown[]) => ({
    type: 'message',
    message: { id: 'msg_fixture', role, created: 1, content },
  });
  const thinking = { type: 'thinking', thinking: 'PRIVATE_REASONING', signature: '' };
  const request = (id: string, name: string, args: Record<string, unknown>) => ({
    type: 'toolRequest',
    id,
    toolCall: { status: 'success', value: { name, arguments: args } },
  });
  const response = (id: string, toolResult: Record<string, unknown>) =>
    message('user', [{ type: 'toolResponse', id, toolResult }]);
  const unparsed = '-32602: Could not interpret tool use parameters for id call_1';

  it('shows the reasoning first, ended by the call it led to', () => {
    const { stream, onActivity, sequence } = gooseTurn();
    stream.event(message('assistant', [thinking, request('call_1', 'shell', { command: 'ls' })]));
    stream.event(
      response('call_1', {
        status: 'success',
        value: { content: [{ type: 'text', text: 'PRIVATE_RESULT' }], isError: false },
      }),
    );
    stream.event(message('assistant', [{ type: 'text', text: 'Done looking.' }]));
    stream.finish();
    expect(sequence()).toEqual([
      'thinking-1:running',
      'thinking-1:completed',
      'native-call_1:running',
      'native-call_1:completed',
      'commentary-2:running',
      'commentary-2:completed',
    ]);
    expect(JSON.stringify(onActivity.mock.calls)).toContain('PRIVATE_REASONING');
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('PRIVATE_RESULT');
  });

  it('ends the reasoning before a call Goose could not parse', () => {
    const { stream, sequence } = gooseTurn();
    stream.event(
      message('assistant', [
        thinking,
        { type: 'toolRequest', id: 'call_1', toolCall: { status: 'error', error: unparsed } },
      ]),
    );
    stream.event(response('call_1', { status: 'error', error: unparsed }));
    stream.event(message('assistant', [{ type: 'text', text: 'Retrying.' }]));
    stream.finish();
    expect(sequence()).toEqual([
      'thinking-1:running',
      'thinking-1:completed',
      'native-call_1:running',
      'native-call_1:failed',
      'commentary-2:running',
      'commentary-2:completed',
    ]);
  });

  it('ends the reasoning for a Pitchcrew call, which only the gateway shows', () => {
    const { stream, sequence } = gooseTurn();
    stream.event(
      message('assistant', [
        thinking,
        request('call_1', 'pitchcrew__pitchcrew_get_card', { cardId: 'PRIVATE_ARG' }),
      ]),
    );
    expect(sequence()).toEqual(['thinking-1:running', 'thinking-1:completed']);
  });
});

it('keeps the reply and later steps when a tool parser throws', () => {
  const original = nativeToolParsers.codex;
  nativeToolParsers.codex = () => () => {
    throw new Error('Fixture parser failure.');
  };
  try {
    const onReply = vi.fn();
    const onActivity = vi.fn();
    const stream = chatEventStream({
      role: { runtime: 'codex' },
      messages: [],
      signal: new AbortController().signal,
      onActivity,
      onReply,
    } as unknown as ChatContext);
    stream.event({ type: 'item.completed', item: { id: 'r', type: 'reasoning', text: 'x' } });
    stream.event({
      type: 'item.completed',
      item: { id: 'a', type: 'agent_message', text: '{"reply":"Hello"}' },
    });
    expect(onReply).toHaveBeenLastCalledWith('Hello');
    expect(onActivity).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reasoning' }));
  } finally {
    nativeToolParsers.codex = original;
  }
});

describe('live turn phase and thinking signals', () => {
  it('emits live connection, turn and tool-preparation phases without leaking arguments', () => {
    const phasesFor = (runtime: RuntimeId, events: Record<string, unknown>[]) => {
      const onPhase = vi.fn<(phase: string) => void>();
      const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
      const stream = chatEventStream({
        role: { runtime },
        messages: [],
        signal: new AbortController().signal,
        onPhase,
        onActivity,
      } as unknown as ChatContext);
      for (const event of events) stream.event(event);
      return {
        phases: onPhase.mock.calls.map(([phase]) => phase),
        activity: onActivity.mock.calls.map(([entry]) => entry),
      };
    };

    const claude = phasesFor('claude-code', [
      { type: 'system', subtype: 'init' },
      { type: 'stream_event', event: { type: 'message_start' } },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: {
            type: 'tool_use',
            id: 'tu_1',
            name: 'mcp__pitchcrew__pitchcrew_read_profile',
          },
        },
      },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 'tu_2', name: 'Read' },
        },
      },
    ]);
    expect(claude.phases).toEqual([
      'Connected. Waiting for response…',
      'Waiting for response…',
      'Reading profile…',
      'Preparing tool call…',
    ]);

    const codex = phasesFor('codex', [
      { type: 'thread.started' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { id: 'r1', type: 'reasoning', text: 'PRIVATE_THOUGHT' } },
      {
        type: 'item.started',
        item: {
          id: 't1',
          type: 'mcp_tool_call',
          server: 'pitchcrew',
          tool: 'pitchcrew_get_card',
          arguments: { secret: 'PRIVATE_ARG' },
        },
      },
    ]);
    expect(codex.phases).toEqual([
      'Connected. Starting turn…',
      'Thinking…',
      'Reading job details…',
    ]);
    expect(codex.activity).toEqual([
      expect.objectContaining({ kind: 'reasoning', status: 'running' }),
      expect.objectContaining({ kind: 'reasoning', status: 'completed' }),
    ]);
    expect(codex.activity.map((entry) => entry.text)).toEqual([undefined, 'PRIVATE_THOUGHT']);
    expect(JSON.stringify(codex)).not.toContain('PRIVATE_ARG');

    const agy = phasesFor('antigravity-cli', [
      { event: 'init' },
      { event: 'step_update', step_update: { step_type: 'user_input', state: 'DONE' } },
      { event: 'step_update', step_update: { step_type: 'thinking', state: 'ACTIVE' } },
      { event: 'step_update', step_update: { step_type: 'thinking', state: 'DONE' } },
      {
        event: 'step_update',
        step_update: {
          step_index: 1,
          step_type: 'tool',
          state: 'ACTIVE',
          tool_name: 'mcp_pitchcrew_pitchcrew_read_profile',
        },
      },
    ]);
    expect(agy.phases).toEqual([
      'Connected. Waiting for response…',
      'Thinking…',
      'Reading profile…',
    ]);
    expect(agy.activity).toEqual([
      expect.objectContaining({ kind: 'reasoning', status: 'running' }),
      expect.objectContaining({ kind: 'reasoning', status: 'completed' }),
    ]);

    const opencode = phasesFor('opencode', [
      { type: 'step_start' },
      { type: 'reasoning', part: { type: 'reasoning', text: 'PRIVATE plan' } },
    ]);
    expect(opencode.phases).toEqual(['Thinking…']);
    expect(opencode.activity).toEqual([
      expect.objectContaining({ kind: 'reasoning', status: 'running' }),
    ]);
    expect(opencode.activity.map((entry) => entry.text)).toEqual(['PRIVATE ']);

    const pi = phasesFor('pi', [
      { type: 'turn_start' },
      {
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_start' },
        message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'PRIVATE' }] },
      },
      {
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_end' },
        message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'PRIVATE' }] },
      },
      {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta' },
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'PRIVATE' },
            { type: 'text', text: '{"reply":"Hi' },
          ],
        },
      },
      {
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'PRIVATE' },
            { type: 'text', text: '{"reply":"Hi"}' },
          ],
        },
      },
      { type: 'tool_execution_end' },
    ]);
    expect(pi.phases).toEqual(['Thinking…', 'Waiting for response…']);
    expect(pi.activity).toEqual([
      expect.objectContaining({ id: 'thinking-1', kind: 'reasoning', status: 'running' }),
      expect.objectContaining({ id: 'thinking-1', kind: 'reasoning', status: 'completed' }),
    ]);
    expect(pi.activity.map((entry) => entry.text)).toEqual([undefined, 'PRIVATE']);
    expect(pi.activity.every((entry) => entry.id === 'thinking-1')).toBe(true);

    expect(
      phasesFor('copilot-cli', [
        { type: 'assistant.turn_start' },
        { type: 'tool.execution_complete' },
      ]).phases,
    ).toEqual(['Thinking…', 'Waiting for response…']);
    expect(
      phasesFor('goose', [
        { type: 'message', message: { role: 'user', content: [{ type: 'toolResponse' }] } },
      ]).phases,
    ).toEqual(['Waiting for response…']);
    expect(phasesFor('grok', [{ type: 'start' }, { type: 'tool_result' }]).phases).toEqual([
      'Thinking…',
      'Waiting for response…',
    ]);
    expect(phasesFor('hermes', [{ type: 'turn_start' }, { type: 'tool_result' }]).phases).toEqual([
      'Thinking…',
      'Waiting for response…',
    ]);
  });

  it('streams live phases, thinking and response-writing signals for workflow runs without messages', () => {
    const onPhase = vi.fn<(phase: string) => void>();
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    const stream = chatEventStream({
      role: { runtime: 'claude-code' },
      signal: new AbortController().signal,
      onPhase,
      onActivity,
    } as unknown as import('@pitchcrew/core').RunContext);
    for (const event of [
      { type: 'system', subtype: 'init' },
      { type: 'stream_event', event: { type: 'message_start' } },
      {
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'thinking' } },
      },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'thinking_delta', thinking: 'PRIVATE_DRAFTING_THOUGHT' },
        },
      },
      { type: 'stream_event', event: { type: 'content_block_stop' } },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: {
            type: 'tool_use',
            id: 'tu_1',
            name: 'mcp__pitchcrew__pitchcrew_lint_packet',
          },
        },
      },
      // The complete assistant message repeats the thinking block; it must not open a second step.
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'PRIVATE_DRAFTING_THOUGHT' },
            {
              type: 'tool_use',
              id: 'tu_1',
              name: 'mcp__pitchcrew__pitchcrew_lint_packet',
              input: { packet: 'PRIVATE' },
            },
          ],
        },
      },
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1' }] },
      },
      { type: 'stream_event', event: { type: 'message_start' } },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: '{"role":"writer","packet":{}}' },
        },
      },
    ])
      stream.event(event);
    stream.finish();
    expect(onPhase.mock.calls.map(([phase]) => phase)).toEqual([
      'Connected. Waiting for response…',
      'Waiting for response…',
      'Checking packet…',
      'Waiting for response…',
      'Waiting for response…',
      'Writing response…',
    ]);
    expect(onActivity.mock.calls.map(([entry]) => `${entry.id}:${entry.status}`)).toEqual([
      'thinking-1:running',
      'thinking-1:completed',
    ]);
    expect(onActivity.mock.calls.map(([entry]) => entry.text).filter(Boolean)).toEqual([
      'PRIVATE_DRAFTING_THOUGHT',
    ]);
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('PRIVATE_DRAFTING_THOUGHTPRIVATE');
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('packet');
  });
});

const activityContext = (secrets?: readonly string[]) => {
  const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
  const stream = activityStream(
    {
      role: { runtime: 'codex' },
      signal: new AbortController().signal,
      onActivity,
    } as unknown as ChatContext,
    secrets,
  );
  const texts = () =>
    onActivity.mock.calls.map(([entry]) => entry).filter((entry) => entry.kind === 'reasoning');
  return { stream, texts };
};

describe('live thinking text', () => {
  it('redacts a secret split across deltas, strips bidi marks, and keeps newlines', () => {
    const secret = 'fixture-secret-value';
    const { stream, texts } = activityContext([secret]);
    stream.thinking('line one\nfixture-sec', true);
    stream.thinking('ret-value\nline two\u202E', true);
    stream.endThinking();
    expect(texts().at(-1)?.text).toBe('line one\n[redacted]\nline two');
    expect(texts().some((entry) => entry.text?.includes('fixture'))).toBe(false);
  });

  it('never shows part of a credential pattern while it is still arriving', () => {
    const { stream, texts } = activityContext();
    stream.thinking('key is sk-ABCDEFGH1234567', true);
    stream.thinking('89XYZabcd then more', true);
    stream.endThinking();
    expect(texts().some((entry) => entry.text?.includes('sk-'))).toBe(false);
    expect(texts().at(-1)?.text).toContain('then more');
  });

  it('never shows the start of a secret that the cap cuts off', () => {
    const { stream, texts } = activityContext(['fixture-secret-value']);
    stream.thinking(`${'a'.repeat(activityLimits.text - 5)}fixture-sec`, true);
    stream.thinking('ret-value', true);
    stream.endThinking();
    expect(texts().some((entry) => entry.text?.includes('fixture'))).toBe(false);
    expect(texts().at(-1)?.text?.endsWith('\u2026')).toBe(true);
  });

  it('redacts a secret that straddles the text cap instead of leaving its prefix', () => {
    const secret = 'fixture-secret-value';
    const { stream, texts } = activityContext([secret]);
    stream.thinking(`${'a'.repeat(activityLimits.text - 10)}${secret}`);
    stream.endThinking();
    const text = texts().at(-1)?.text ?? '';
    expect(text).toContain('[redacted]');
    expect(text).not.toContain(secret.slice(0, 8));
    expect(text).not.toContain('fixture-sec');
  });

  it('stops growing once thinking text passes the cap', () => {
    const { stream, texts } = activityContext();
    stream.thinking('b'.repeat(activityLimits.text - 10), true);
    stream.thinking('c'.repeat(40), true);
    const frozen = texts().at(-1)?.text ?? '';
    expect(frozen.endsWith('…')).toBe(true);
    expect(frozen.length).toBeLessThanOrEqual(activityLimits.text);
    stream.thinking('MORE', true);
    expect(texts().at(-1)?.text).toBe(frozen);
    expect(texts().filter((entry) => entry.text === frozen)).toHaveLength(1);
  });

  it('replaces a reasoning snapshot and appends a later delta without opening another step', () => {
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    const stream = chatEventStream({
      role: { runtime: 'codex' },
      signal: new AbortController().signal,
      onActivity,
    } as unknown as ChatContext);
    stream.event({
      type: 'item.updated',
      item: { id: 'r', type: 'reasoning', text: 'first pass' },
    });
    stream.event({
      type: 'item.updated',
      item: { id: 'r', type: 'reasoning', text: 'second pass' },
    });
    expect(onActivity.mock.calls.map(([entry]) => entry.text)).toEqual(['first ', 'second ']);
    expect(new Set(onActivity.mock.calls.map(([entry]) => entry.id)).size).toBe(1);
  });

  it('excludes redacted thinking and child-stream thinking', () => {
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    const stream = chatEventStream({
      role: { runtime: 'claude-code' },
      signal: new AbortController().signal,
      onActivity,
    } as unknown as ChatContext);
    stream.event({
      type: 'stream_event',
      event: {
        type: 'content_block_start',
        content_block: { type: 'redacted_thinking', data: 'SECRET_REDACTED_BLOCK' },
      },
    });
    stream.event({
      type: 'stream_event',
      parent_tool_use_id: 'child',
      event: {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'child thought' },
      },
    });
    stream.event({
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'visible' },
      },
    });
    stream.finish();
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('SECRET_REDACTED_BLOCK');
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('child thought');
    expect(onActivity.mock.calls.map(([entry]) => entry.text).filter(Boolean)).toEqual(['visible']);
  });

  it('does not open a second step for a Pi text delta after thinking ends', () => {
    const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
    const stream = chatEventStream({
      role: { runtime: 'pi' },
      signal: new AbortController().signal,
      onActivity,
    } as unknown as ChatContext);
    const thinking = (type: string, text = 'kept') =>
      stream.event({
        type: 'message_update',
        assistantMessageEvent: { type },
        message: { role: 'assistant', content: [{ type: 'thinking', thinking: text }] },
      });
    thinking('thinking_start', 'kept');
    thinking('thinking_delta', 'kept longer');
    thinking('thinking_end', 'kept longer');
    stream.event({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta' },
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'kept longer and more' },
          { type: 'text', text: 'Answer' },
        ],
      },
    });
    const reasoning = onActivity.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.kind === 'reasoning');
    expect(reasoning.map((entry) => entry.id)).toEqual(['thinking-1', 'thinking-1', 'thinking-1']);
    expect(reasoning.map((entry) => entry.text)).toEqual([undefined, 'kept ', 'kept longer']);
  });

  it('appends Copilot, Goose and Grok reasoning deltas and replaces OpenCode snapshots', () => {
    const textsFor = (runtime: RuntimeId, events: Record<string, unknown>[]) => {
      const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
      const stream = chatEventStream({
        role: { runtime },
        signal: new AbortController().signal,
        onActivity,
      } as unknown as ChatContext);
      for (const event of events) stream.event(event);
      stream.finish();
      return onActivity.mock.calls.map(([entry]) => entry.text).filter(Boolean);
    };
    expect(
      textsFor('copilot-cli', [
        { type: 'assistant.reasoning_delta', data: { deltaContent: 'one ' } },
        { type: 'assistant.reasoning_delta', data: { deltaContent: 'two' } },
        { type: 'assistant.reasoning_delta', agentId: 'child', data: { deltaContent: 'hidden' } },
      ]),
    ).toEqual(['one ', 'one two']);
    expect(
      textsFor('grok', [
        { type: 'thought', data: 'Let me ' },
        { type: 'thought', data: 'check.' },
      ]),
    ).toEqual(['Let me ', 'Let me check.']);
    const gooseThought = (thinking: string) => ({
      type: 'message',
      message: { role: 'assistant', content: [{ type: 'thinking', thinking }] },
    });
    expect(textsFor('goose', [gooseThought('Read the '), gooseThought('job.')])).toEqual([
      'Read the ',
      'Read the job.',
    ]);
    expect(
      textsFor('opencode', [
        { type: 'reasoning', part: { type: 'reasoning', text: 'first draft' } },
        { type: 'reasoning', part: { type: 'reasoning', text: 'second draft' } },
      ]),
    ).toEqual(['first ', 'second ', 'second draft']);
  });
});
