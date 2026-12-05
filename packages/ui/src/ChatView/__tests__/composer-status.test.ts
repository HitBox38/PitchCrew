import { describe, expect, it } from 'vitest';
import { messageTargets, recipientLabel } from '../composer-status.ts';

const names: Record<string, string> = { writer: 'Writer', reviewer: 'Reviewer', scout: 'Scout' };
const name = (id: string) => names[id] ?? id;
const crew = ['writer', 'reviewer', 'scout'];

describe('composer recipient', () => {
  it('addresses everyone in a group unless participants are mentioned', () => {
    expect(recipientLabel(messageTargets('Draft it', crew), crew, name)).toBe('Everyone');
    expect(recipientLabel(messageTargets('@reviewer check', crew), crew, name)).toBe('Reviewer');
    expect(recipientLabel(messageTargets('@writer and @scout', crew), crew, name)).toBe(
      'Writer and Scout',
    );
    expect(recipientLabel(messageTargets('@tracker look', crew), crew, name)).toBe(
      'No participant',
    );
  });
  it('previews only the leading addressee when another agent is mentioned for later', () => {
    expect(
      recipientLabel(
        messageTargets('@writer Revise. After saving, @reviewer should check.', crew),
        crew,
        name,
      ),
    ).toBe('Writer');
  });
});
