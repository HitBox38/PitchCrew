import type { ChatMessage, ChatReference } from '@pitchcrew/core';
import { agentChatReferences, leadingChatAddresses } from '@pitchcrew/core/chat-references';
import { changeComposer, composerState } from './composer-state.ts';

const shiftReferences = (references: readonly ChatReference[], delta: number): ChatReference[] =>
  references.map((ref) => ({ ...ref, start: ref.start + delta, end: ref.end + delta }));

const addressBodyStart = (text: string, end: number) =>
  end + (text.slice(end).match(/^\s*[:,]?\s*/)?.[0].length ?? 0);

const formatExcerpt = (raw: string, limit: number) => {
  const cleaned = raw.trim().replace(/\r\n?/g, '\n');
  if (!cleaned) return '';
  const shortened = cleaned.length > limit ? `${cleaned.slice(0, limit).trimEnd()}…` : cleaned;
  return shortened
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
};

const firstLineExcerpt = (content: string) => {
  const line = content
    .split(/\r?\n/)
    .map((entry) => entry.replace(/^>\s*/, '').trim())
    .find(Boolean);
  return line ? formatExcerpt(line, 160) : '';
};

/**
 * Prepends an atomic `@agent` address token into the thread draft without wiping user text
 * or breaking offsets on existing references.
 */
export const insertAgentMention = (thread: string, role: { id: string; name: string }) => {
  const { text, references } = composerState(thread).draft;
  const token = `@${role.id}`;
  if (leadingChatAddresses(text).some((address) => address.query === role.id)) return;
  const prefix = `${token} `;
  const agentRef: ChatReference = {
    kind: 'agent',
    id: role.id,
    label: role.name,
    token,
    start: 0,
    end: token.length,
  };
  const nextText = text.length ? `${prefix}${text}` : prefix;
  const nextRefs = [agentRef, ...shiftReferences(references, prefix.length)];
  changeComposer(thread, nextText, nextRefs);
};

/** Replaces the leading address list, so the message goes only to these agents (one or everyone). */
export const addressAgents = (thread: string, agents: readonly { id: string; name: string }[]) => {
  const { text, references } = composerState(thread).draft;
  const last = leadingChatAddresses(text).at(-1);
  const cut = last ? addressBodyStart(text, last.end) : 0;
  const prefix = `${agents.map(({ id }) => `@${id}`).join(' ')}: `;
  changeComposer(thread, prefix + text.slice(cut), [
    ...agentChatReferences(prefix, agents),
    ...shiftReferences(
      references.filter((ref) => ref.start >= cut),
      prefix.length - cut,
    ),
  ]);
};

/**
 * Inserts a reply quote and/or `@agent` address into the thread draft while preserving
 * any unsent text and reference offsets.
 */
export const insertReplyQuote = (
  thread: string,
  message: ChatMessage,
  senderName: string,
  participants: readonly string[],
  selectionText?: string,
) => {
  const isAgent = participants.includes(message.from);
  const isGroupAgent = participants.length > 1 && isAgent;
  const selected = selectionText?.trim() ? formatExcerpt(selectionText, 240) : '';
  if (!selected && isGroupAgent) {
    insertAgentMention(thread, { id: message.from, name: senderName });
    return;
  }
  const quote = selected || firstLineExcerpt(message.content);
  if (!quote) return;
  const { text, references } = composerState(thread).draft;
  const last = leadingChatAddresses(text).at(-1);
  const cut = last ? addressBodyStart(text, last.end) : 0;
  // Without a leading address, an @mention inside the quote would become the route, even in a direct chat.
  const includeMention = isAgent && !last;
  const address = includeMention ? `@${message.from}` : text.slice(0, cut).trimEnd();
  const prefix = `${address ? `${address}\n\n` : ''}${quote}\n\n`;
  changeComposer(thread, prefix + text.slice(cut), [
    ...(includeMention
      ? agentChatReferences(address, [{ id: message.from, name: senderName }])
      : []),
    ...references.filter((ref) => ref.end <= cut),
    ...shiftReferences(
      references.filter((ref) => ref.start >= cut),
      prefix.length - cut,
    ),
  ]);
};
