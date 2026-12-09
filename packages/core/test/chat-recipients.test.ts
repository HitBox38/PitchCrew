import { expect, it } from 'vitest';
import { chatTokens, mentionedParticipants } from '../src/chat-references.ts';

const participants = ['writer', 'reviewer', 'scout'];

it.each([
  '@writer Revise first. After saving, @reviewer should independently re-review.',
  '  @writer: Revise first. Later, @reviewer should check it.',
  '@writer Revise the packet and @reviewer check it.',
  '@writer or @reviewer can check it.',
])('uses the leading address list rather than later references: %s', (text) => {
  expect(mentionedParticipants(text, participants)).toEqual(['writer']);
});

it.each([
  '@writer @reviewer: Check it.',
  '@writer, @reviewer Check it.',
  '@writer and @reviewer Check it.',
  '@writer & @reviewer Check it.',
])('supports multiple explicit addressees: %s', (text) => {
  expect(mentionedParticipants(text, participants)).toEqual(['writer', 'reviewer']);
});

it('keeps inline-only routing and unaddressed broadcasts compatible', () => {
  expect(mentionedParticipants('Please ask @reviewer to check.', participants)).toEqual([
    'reviewer',
  ]);
  expect(mentionedParticipants('Check this.', participants)).toEqual(participants);
  expect(mentionedParticipants('`@writer` https://example.com/@reviewer', participants)).toEqual(
    participants,
  );
  expect(mentionedParticipants('@unknown Ask @writer later.', participants)).toEqual([]);
});

it('ignores @mentions and $skills on quoted lines', () => {
  expect(mentionedParticipants('> Ask @reviewer\n\nok', participants)).toEqual(participants);
  expect(mentionedParticipants('@writer\n\n> Ask @reviewer\n\nok', participants)).toEqual([
    'writer',
  ]);
  expect(
    chatTokens('@writer\n\n> Try $tailor-resume first\n\nhi').map(({ query }) => query),
  ).toEqual(['writer']);
});
