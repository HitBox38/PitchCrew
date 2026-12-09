import { activityStream, showsActivity } from './activity/index.ts';
import { nativeToolParsers } from './activity/parsers.ts';
import { asRecord, asString, runtimeDirectory } from './activity/native-tools.ts';
import {
  crewActionForTool,
  crewToolLabelsFor,
  type ChatContext,
  type RunContext,
} from '@pitchcrew/core';

// Decode only the reply string in the structured chat answer. Never display JSON,
// reasoning, tool arguments/results or incomplete escape sequences in the chat.
export const partialReply = (raw: string): string => {
  const match = raw.match(/^\s*(?:```(?:json)?\s*)?\{\s*"reply"\s*:\s*"/);
  if (!match) return '';
  let text = '';
  for (let i = match[0].length; i < raw.length; i++) {
    const char = raw[i];
    if (char === '"') break;
    if (char !== '\\') {
      if (char.charCodeAt(0) < 32) return '';
      text += char;
      continue;
    }
    const escaped = raw[++i];
    if (escaped === undefined) break;
    if (escaped === 'u') {
      const hex = raw.slice(i + 1, i + 5);
      if (hex.length < 4) break;
      if (!/^[\da-f]{4}$/i.test(hex)) return '';
      text += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else {
      const value = { '"': '"', '\\': '\\', '/': '/', n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[
        escaped
      ];
      if (value === undefined) return '';
      text += value;
    }
  }
  // Hold a trailing high surrogate until its matching low surrogate arrives.
  return text.slice(0, 12000).replace(/[\uD800-\uDBFF]$/, '');
};

export const replyPreview = (context: RunContext | ChatContext) => {
  let previous = '';
  return (raw: string) => {
    if (!('messages' in context) || !context.onReply || context.signal.aborted) return;
    const text = partialReply(raw);
    if (text === previous) return;
    previous = text;
    context.onReply(text);
  };
};

const textParts = (content: unknown): string => {
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
};

const crewToolPhase = (tool: string) =>
  `${crewToolLabelsFor(crewActionForTool(tool) ?? '').running}…`;

const antigravityPitchcrewTool = (step: Record<string, unknown>) => {
  const info = asRecord(step.tool_info);
  const name = asString(step.tool_name) ?? asString(info?.name);
  if (!name) return undefined;
  if (name.startsWith('mcp_pitchcrew_')) return name.slice('mcp_pitchcrew_'.length);
  if (name === 'call_mcp_tool') {
    const args = asRecord(info?.parameters);
    if (asString(args?.ServerName) === 'pitchcrew') return asString(args?.ToolName);
  }
  return undefined;
};

// Native protocol handling belongs to adapters. Final result extraction remains
// separate so a preview can never turn an incomplete/failed run into success.
export const chatEventStream = (
  context: RunContext | ChatContext,
  /** Exact secret values from the runtime's environment, removed from tool steps. */
  secrets: readonly string[] = [],
) => {
  const preview = replyPreview(context);
  const activity = activityStream(context, secrets);
  const phase = (text: string) => {
    if (!context.signal.aborted) context.onPhase?.(text);
  };
  const streams =
    showsActivity(context) ||
    Boolean(context.onPhase) ||
    ('messages' in context && Boolean(context.onReply));
  // Turns with activity callbacks show the runtime's own tool calls as steps; other runs read
  // them only when they report failed calls for diagnostics.
  const tools =
    showsActivity(context) || context.onToolFailure
      ? nativeToolParsers[context.role.runtime]?.({ cwd: runtimeDirectory(context) })
      : undefined;
  let raw = '';
  let itemId: unknown;
  let claudeBlockType: string | undefined;
  let claudeStreamedThinking = false;
  const replace = (text: string) => {
    raw = text;
    activity.text(raw);
    preview(raw);
    if (raw && /^\s*[[{`]/.test(raw) && !partialReply(raw)) phase('Writing response…');
  };
  const append = (text: string) => replace(raw + text);
  return {
    replace,
    finish: () => activity.boundary(),
    event: (event: Record<string, unknown>) => {
      // Parsers keep state, so every path hands them each event exactly once. In a chat turn
      // that is after the event's own thinking marker: a message carrying its reasoning with a
      // call (Goose) shows the reasoning first, and the call's start then ends it.
      const forwardTools = () => {
        if (tools)
          try {
            for (const call of tools(event)) activity.tool(call);
          } catch {
            /* A tool parser must never change the reply or the run's result. */
          }
      };
      if (!streams) return forwardTools();
      const data = event.data as Record<string, unknown> | undefined;
      const message = event.message as { role?: string; content?: unknown } | undefined;
      // Sub-agent work stays out of the turn: Claude's parent id, Copilot's deprecated parent id
      // and its current envelope agent id. Parsers skip those calls themselves.
      if (
        event.parent_tool_use_id ||
        data?.parentToolCallId ||
        (context.role.runtime === 'copilot-cli' && event.agentId)
      )
        return forwardTools();
      const item = event.item as { type?: string; server?: string; tool?: string } | undefined;
      const nested = event.event as
        | { delta?: { type?: string }; content_block?: { type?: string }; type?: string }
        | undefined;
      const part = asRecord(event.part);
      const stepUpdate = event.event === 'step_update' ? asRecord(event.step_update) : undefined;
      const assistantEvent = asRecord(event.assistantMessageEvent);
      const stepType = asString(stepUpdate?.step_type);
      const antigravityThinking =
        stepType === 'thinking' || stepType === 'thought' || stepType === 'planner_thought';
      const piRuntime = context.role.runtime === 'pi' || context.role.runtime === 'oh-my-pi';
      const piThinking =
        assistantEvent?.type === 'thinking_start' || assistantEvent?.type === 'thinking_delta';
      const claudeStreamThinking =
        nested?.delta?.type === 'thinking_delta' ||
        nested?.content_block?.type === 'thinking' ||
        nested?.content_block?.type === 'redacted_thinking';
      if (claudeStreamThinking) claudeStreamedThinking = true;
      const claudeDuplicateAssistantThinking =
        context.role.runtime === 'claude-code' &&
        event.type === 'assistant' &&
        claudeStreamedThinking;
      if (context.role.runtime === 'claude-code' && event.type === 'assistant')
        claudeStreamedThinking = false;
      const thinkingBlocks = (content: unknown) =>
        (Array.isArray(content) ? content : [])
          .filter((block) => asRecord(block)?.type === 'thinking')
          .map((block) => asString(asRecord(block)?.thinking))
          .filter((value): value is string => !!value)
          .join('\n');
      // Antigravity, Hermes and Demo stay marker-only. Claude never reads redacted_thinking or
      // the replayed assistant message; Pi reads content only on thinking_start and thinking_delta.
      const thinkingPayload = (): { text: string; append: boolean } | undefined => {
        if (context.role.runtime === 'claude-code') {
          const delta = asRecord(nested?.delta);
          const text = asString(delta?.thinking);
          if (delta?.type === 'thinking_delta' && text) return { text, append: true };
          return;
        }
        if (context.role.runtime === 'codex' && item?.type === 'reasoning') {
          const text = asString(asRecord(event.item)?.text);
          if (text) return { text, append: false };
          return;
        }
        if (context.role.runtime === 'copilot-cli' && event.type === 'assistant.reasoning_delta') {
          const text = asString(data?.deltaContent);
          if (text) return { text, append: true };
          return;
        }
        // Goose and Grok stream text as deltas (see their `append` cases below), so thinking appends too.
        if (context.role.runtime === 'goose') {
          const text = thinkingBlocks(message?.content);
          if (text) return { text, append: true };
          return;
        }
        if (context.role.runtime === 'grok' && event.type === 'thought') {
          const text = asString(event.data);
          if (text) return { text, append: true };
          return;
        }
        if (context.role.runtime === 'opencode' && part?.type === 'reasoning') {
          const text = asString(part.text);
          if (text) return { text, append: false };
          return;
        }
        if (piRuntime && piThinking) {
          const text = thinkingBlocks(message?.content);
          if (text) return { text, append: false };
        }
        return;
      };
      if (
        item?.type === 'reasoning' ||
        claudeStreamThinking ||
        event.type === 'assistant.reasoning_delta' ||
        event.type === 'thought' ||
        event.type === 'thinking' ||
        event.type === 'reasoning' ||
        part?.type === 'reasoning' ||
        antigravityThinking ||
        piThinking ||
        (!piRuntime &&
          !claudeDuplicateAssistantThinking &&
          Array.isArray(message?.content) &&
          message.content.some(
            (block) => block?.type === 'thinking' || block?.type === 'redacted_thinking',
          ))
      ) {
        const payload = thinkingPayload();
        if (payload) activity.thinking(payload.text, payload.append);
        else activity.thinking();
        if (
          (item?.type === 'reasoning' && event.type === 'item.completed') ||
          (antigravityThinking && asString(stepUpdate?.state) === 'DONE')
        )
          activity.endThinking();
      }
      if (assistantEvent?.type === 'thinking_end') activity.endThinking();
      forwardTools();
      if (
        ['tool_use', 'tool_call', 'tool.execution_start', 'tool_execution_start'].includes(
          String(event.type),
        ) ||
        nested?.content_block?.type === 'tool_use' ||
        item?.type === 'mcp_tool_call'
      )
        activity.boundary();
      switch (context.role.runtime) {
        case 'claude-code': {
          if (event.parent_tool_use_id) return;
          if (event.type === 'system' && event.subtype === 'init')
            phase('Connected. Waiting for response…');
          if (
            event.type === 'user' &&
            Array.isArray(message?.content) &&
            message.content.some((block) => block?.type === 'tool_result')
          )
            phase('Waiting for response…');
          const stream = event.event as
            | {
                type?: string;
                delta?: { type?: string; text?: string };
                content_block?: { type?: string; name?: string };
              }
            | undefined;
          if (event.type === 'stream_event') {
            if (stream?.type === 'message_start') {
              claudeBlockType = undefined;
              claudeStreamedThinking = false;
              replace('');
              phase('Waiting for response…');
            }
            if (stream?.type === 'content_block_start') {
              claudeBlockType = asString(stream.content_block?.type);
              if (stream.content_block?.type === 'tool_use') {
                replace('');
                const name = asString(stream.content_block.name);
                const pitchcrew = name?.startsWith('mcp__pitchcrew__')
                  ? name.slice('mcp__pitchcrew__'.length)
                  : undefined;
                phase(pitchcrew ? crewToolPhase(pitchcrew) : 'Preparing tool call…');
              }
            }
            if (stream?.type === 'content_block_stop') {
              if (claudeBlockType === 'thinking' || claudeBlockType === 'redacted_thinking')
                activity.endThinking();
              claudeBlockType = undefined;
            }
            if (
              stream?.type === 'content_block_delta' &&
              stream.delta?.type === 'text_delta' &&
              typeof stream.delta.text === 'string'
            )
              append(stream.delta.text);
          }
          break;
        }
        case 'codex': {
          if (event.type === 'thread.started') phase('Connected. Starting turn…');
          if (event.type === 'turn.started') phase('Thinking…');
          const codexItem = event.item as
            | { id?: string; type?: string; text?: string; server?: string; tool?: string }
            | undefined;
          if (
            event.type === 'item.started' &&
            codexItem?.type === 'mcp_tool_call' &&
            codexItem.server === 'pitchcrew' &&
            typeof codexItem.tool === 'string'
          )
            phase(crewToolPhase(codexItem.tool));
          if (
            event.type === 'item.completed' &&
            codexItem?.type === 'mcp_tool_call' &&
            codexItem.server === 'pitchcrew'
          )
            phase('Waiting for response…');
          if (
            ['item.started', 'item.updated', 'item.completed'].includes(String(event.type)) &&
            codexItem?.type === 'agent_message' &&
            typeof codexItem.text === 'string'
          ) {
            if (codexItem.id !== itemId) {
              itemId = codexItem.id;
              replace('');
            }
            replace(codexItem.text);
          }
          break;
        }
        case 'antigravity-cli': {
          if (event.event === 'init') {
            phase('Connected. Waiting for response…');
            break;
          }
          if (!stepUpdate) break;
          if (stepType === 'user_input') phase('Thinking…');
          if (stepType === 'tool') {
            activity.boundary();
            replace('');
            if (asString(stepUpdate.state) === 'DONE') phase('Waiting for response…');
            else {
              const pitchcrew = antigravityPitchcrewTool(stepUpdate);
              if (pitchcrew) phase(crewToolPhase(pitchcrew));
            }
          }
          if (stepType === 'agent_response' && typeof stepUpdate.text_delta === 'string')
            append(stepUpdate.text_delta);
          break;
        }
        case 'copilot-cli':
          if (event.type === 'assistant.turn_start') phase('Thinking…');
          if (event.type === 'tool.execution_complete') phase('Waiting for response…');
          if (event.type === 'tool.execution_start') replace('');
          if (
            event.type === 'assistant.message_delta' &&
            data?.messageId &&
            data.messageId !== itemId
          ) {
            itemId = data.messageId;
            replace('');
          }
          if (
            event.type === 'assistant.message_delta' &&
            !data?.parentToolCallId &&
            typeof data?.deltaContent === 'string'
          )
            append(data.deltaContent);
          if (
            event.type === 'assistant.message' &&
            !data?.parentToolCallId &&
            typeof data?.content === 'string'
          )
            replace(data.content);
          break;
        case 'goose':
          if (
            event.type === 'message' &&
            message?.role === 'user' &&
            Array.isArray(message.content) &&
            message.content.some((block) => block?.type === 'toolResponse')
          )
            phase('Waiting for response…');
          if (event.type === 'message' && message?.role === 'assistant') {
            if (
              Array.isArray(message.content) &&
              message.content.some((block) => block?.type === 'toolRequest')
            )
              replace('');
            else append(textParts(message.content));
          }
          break;
        case 'hermes':
          if (event.type === 'turn_start' || event.type === 'start') phase('Thinking…');
          if (event.type === 'tool_result') phase('Waiting for response…');
          if (event.type === 'tool_use') replace('');
          if (event.type === 'text' && typeof event.text === 'string') append(event.text);
          break;
        case 'grok':
          if (event.type === 'start' || event.type === 'turn_start') phase('Thinking…');
          if (event.type === 'tool_result') phase('Waiting for response…');
          if (event.type === 'tool_call') replace('');
          if (event.type === 'text' && typeof event.data === 'string') append(event.data);
          break;
        case 'pi':
        case 'oh-my-pi':
          if (event.type === 'turn_start' || event.type === 'agent_start') phase('Thinking…');
          if (event.type === 'tool_execution_end') phase('Waiting for response…');
          if (event.type === 'message_start' || event.type === 'tool_execution_start') replace('');
          if (
            (event.type === 'message_update' || event.type === 'message_end') &&
            message?.role === 'assistant'
          )
            replace(textParts(message.content));
          break;
        case 'opencode': {
          if (event.type === 'step_start') phase('Thinking…');
          const textPart = event.part as { type?: string; text?: string } | undefined;
          if (event.type === 'tool_use') {
            replace('');
            phase('Waiting for response…');
          }
          if (
            event.type === 'text' &&
            textPart?.type === 'text' &&
            typeof textPart.text === 'string'
          )
            replace(textPart.text);
          break;
        }
      }
    },
  };
};
