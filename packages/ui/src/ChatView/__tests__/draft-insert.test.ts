import { beforeEach, expect, it } from 'vitest';
import type { ChatMessage } from '@pitchcrew/core';
import {
  agentChatReferences,
  mentionedParticipants,
  validChatReferences,
} from '@pitchcrew/core/chat-references';
import { changeComposer, composerState, useComposerStore } from '../composer-state.ts';
import { addressAgents, insertReplyQuote } from '../draft-insert.ts';

const thread = 'practice-group';
const roles = [
  { id: 'writer', name: 'Writer' },
  { id: 'reviewer', name: 'Reviewer' },
  { id: 'scout', name: 'Scout' },
];
const participants = roles.map(({ id }) => id);
const saveDraft = (text: string) => changeComposer(thread, text, agentChatReferences(text, roles));
const reply: ChatMessage = {
  id: 'practice-reply',
  threadId: thread,
  from: 'writer',
  to: 'user',
  content: 'Ask @reviewer',
  createdAt: '2026-01-01T00:00:00.000Z',
  cardId: null,
  runId: null,
};

beforeEach(() => useComposerStore.setState({ threads: {} }));

it.each([
  '@writer Ask @reviewer to check.',
  '@writer and @scout: Ask @reviewer to check.',
  'Ask @reviewer to check.',
])('addresses everyone and preserves the inline reference in %s', (draft) => {
  saveDraft(draft);
  addressAgents(thread, roles);
  const { text, references } = composerState(thread).draft;
  expect(text).toBe('@writer @reviewer @scout: Ask @reviewer to check.');
  expect(mentionedParticipants(text, participants)).toEqual(participants);
  expect(references).toEqual(agentChatReferences(text, roles));
});

it.each(['@reviewer hello', '@writer @reviewer @scout: hello', 'hello'])(
  'routing to one agent replaces the address list in %s',
  (draft) => {
    saveDraft(draft);
    addressAgents(thread, [roles[0]!]);
    const { text, references } = composerState(thread).draft;
    expect(text).toBe('@writer: hello');
    expect(mentionedParticipants(text, participants)).toEqual(['writer']);
    expect(validChatReferences(text, references)).toEqual(references);
  },
);

it('addresses the sender when quoting in a direct chat, so a quoted @mention cannot reroute', () => {
  insertReplyQuote(thread, reply, 'Writer', ['writer'], reply.content);
  const { text, references } = composerState(thread).draft;
  expect(text).toBe('@writer\n\n> Ask @reviewer\n\n');
  expect(mentionedParticipants(text, ['writer'])).toEqual(['writer']);
  expect(validChatReferences(text, references)).toEqual(references);
});

it('quotes below the existing address and keeps its routing and both reference offsets', () => {
  saveDraft('@writer: Ask @scout for another example.');
  insertReplyQuote(thread, reply, 'Writer', participants, reply.content);
  const { text, references } = composerState(thread).draft;
  expect(text).toBe('@writer:\n\n> Ask @reviewer\n\nAsk @scout for another example.');
  expect(mentionedParticipants(text, participants)).toEqual(['writer']);
  expect(references.map(({ id }) => id)).toEqual(['writer', 'scout']);
  expect(validChatReferences(text, references)).toEqual(references);
});

it('addresses the sender when quoting into a group draft without an explicit address', () => {
  saveDraft('Ask @scout for another example.');
  insertReplyQuote(thread, reply, 'Writer', participants, reply.content);
  const { text, references } = composerState(thread).draft;
  expect(mentionedParticipants(text, participants)).toEqual(['writer']);
  expect(references.map(({ id }) => id)).toEqual(['writer', 'scout']);
  expect(validChatReferences(text, references)).toEqual(references);
});
