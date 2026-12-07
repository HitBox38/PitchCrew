import type { UserInputRequest } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { activeQuestion, answerFieldMeta, optionShortcut, submitsAnswer } from '../helpers.ts';

describe('shared question dock selection', () => {
  const questions = [{ id: 'first' }, { id: 'second' }];
  it('keeps a chosen pending question active instead of switching to the first', () => {
    expect(activeQuestion(questions, 'second')).toBe('second');
  });
});

const key = (overrides: Partial<Parameters<typeof submitsAnswer>[0]> = {}) => ({
  key: 'Enter',
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...overrides,
});

describe('question answer keys', () => {
  it('answers on Enter and keeps Shift+Enter for a new line', () => {
    expect(submitsAnswer(key())).toBe(true);
    expect(submitsAnswer(key({ shiftKey: true }))).toBe(false);
    expect(submitsAnswer(key({ altKey: true }))).toBe(false);
  });

  it('leaves IME composition and other keys alone', () => {
    expect(submitsAnswer(key({ isComposing: true }))).toBe(false);
    expect(submitsAnswer(key({ key: 'a' }))).toBe(false);
  });
});

describe('question option shortcuts', () => {
  const press = (key: string, extra: Partial<KeyboardEvent> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...extra,
  });

  it('maps 1–9 to existing options only', () => {
    expect(optionShortcut(press('1'), 2)).toBe(0);
    expect(optionShortcut(press('2'), 2)).toBe(1);
    expect(optionShortcut(press('3'), 2)).toBeNull();
    expect(optionShortcut(press('0'), 2)).toBeNull();
  });

  it('ignores modified presses so app shortcuts keep working', () => {
    expect(optionShortcut(press('1', { metaKey: true }), 2)).toBeNull();
    expect(optionShortcut(press('1', { ctrlKey: true }), 2)).toBeNull();
    expect(optionShortcut(press('1', { altKey: true }), 2)).toBeNull();
  });
});

describe('answerFieldMeta proposed note', () => {
  const baseQuestion = {
    id: 'q1',
    threadId: 't1',
    sourceThreadId: 't1',
    roleId: 'documenter',
    runId: 'r1',
    messageId: 'm1',
    cardId: null,
    question: 'Approve saving note.md?',
    reason: 'Destination: Profile.',
    continuationNotes: '',
    options: [
      { id: 'approve-profile-edit', label: 'Approve edit', description: '' },
      { id: 'decline-profile-edit', label: 'Decline edit', description: '' },
    ],
    multiSelect: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'pending' as const,
  } satisfies UserInputRequest;
  const form = { answerOnSubmit: false, selected: [] as readonly string[] };

  it('returns null when there is no proposed note content', () => {
    expect(answerFieldMeta(baseQuestion, form).proposedNote).toBeNull();
  });

  it('preserves empty and Markdown note content verbatim', () => {
    const empty: UserInputRequest = {
      ...baseQuestion,
      profileEditConfirmation: {
        digest: 'a'.repeat(64),
        edit: { action: 'save', name: 'note.md', baseline: null, content: '' },
      },
    };
    const markdown: UserInputRequest = {
      ...baseQuestion,
      profileEditConfirmation: {
        digest: 'b'.repeat(64),
        edit: { action: 'save', name: 'note.md', baseline: null, content: '# Heading\n\nBody' },
      },
    };
    expect(answerFieldMeta(empty, form).proposedNote).toBe('');
    expect(answerFieldMeta(markdown, form).proposedNote).toBe('# Heading\n\nBody');
  });
});
