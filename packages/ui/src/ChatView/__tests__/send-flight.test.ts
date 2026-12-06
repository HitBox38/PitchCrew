import { expect, it } from 'vitest';
import { sameSend } from '../send-flight.ts';

const pending = {
  id: 'send-1',
  text: ' Hi ',
  references: [],
  createdAt: '2026-11-10T10:00:00.000Z',
  before: ['older'],
};
const saved = {
  id: 'm1',
  threadId: 'a',
  from: 'user' as const,
  to: 'crew' as const,
  content: 'Hi',
  cardId: null,
  runId: null,
  createdAt: '2026-11-10T09:59:00.000Z',
};

it('identifies an unlinked saved message by its text, unless it was already on screen', () => {
  expect(sameSend(pending, saved)).toBe(true);
  expect(sameSend(pending, { ...saved, id: 'older' })).toBe(false);
  expect(sameSend(pending, { ...saved, from: 'career-coach' })).toBe(false);
});
