import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Conversation, Snapshot } from '@pitchcrew/core';
import { expect, it, vi } from 'vitest';
import { EarlierWork } from '../EarlierWork.tsx';
import { EarlierHistory } from '../EarlierHistory.tsx';
import { HistoryDivider } from '../HistoryDivider.tsx';
import { bridgeSlidItems, localHistoryPage } from '../useEarlierTurns.ts';
import { useThreadFrame } from '../../context.ts';

vi.mock('../../context.ts', () => ({ useThreadFrame: vi.fn() }));

const sibling = (id: string, fields: Partial<Conversation> = {}) =>
  ({
    id,
    title: id,
    cardId: 'job',
    kind: 'direct',
    participants: ['scout'],
    ...fields,
  }) as Conversation;
const current = sibling('Current');
const data = {
  roles: [{ id: 'scout', name: 'Scout' }],
  runs: [],
  tasks: [],
  chatRequests: [],
  messages: ['Current', 'Older'].map((threadId) => ({
    id: threadId,
    threadId,
    from: 'scout',
    to: 'user',
    runId: null,
    cardId: 'job',
    createdAt: '2026-06-03T16:00:00Z',
    content: `Message in ${threadId}`,
  })),
} as unknown as Snapshot;
const render = (conversations: Conversation[], chat: Conversation | null = current) => {
  vi.mocked(useThreadFrame).mockReturnValue({
    chat,
    card: { id: 'job' },
    current: { conversations },
    app: { data },
  } as unknown as ReturnType<typeof useThreadFrame>);
  return renderToStaticMarkup(createElement(EarlierWork));
};

it('shows only real siblings and keeps archived and read-only history reachable', () => {
  const unrelated = [
    current,
    sibling('Removed', { deletedAt: '2026-06-03' }),
    sibling('Elsewhere', { cardId: 'elsewhere' }),
  ];
  expect(render(unrelated)).toBe('');
  const result = render([
    ...unrelated,
    sibling('Archive', { archived: true }),
    sibling('Crew', { kind: 'agent_dm' }),
  ]);
  expect(result).toContain('aria-label="Earlier conversations"');
  expect(result).toContain('<span>2</span>');
  expect(result).toContain('aria-expanded="false"');
  expect(result).not.toContain('Current');
  expect(render([sibling('Archive', { archived: true })], null)).toContain('Earlier conversations');
});

it('previews only the selected history without exposing its message actions', () => {
  const html = renderToStaticMarkup(createElement(EarlierHistory, { data, thread: 'Older' }));
  expect(html).toContain('Message in Older');
  expect(html).not.toContain('Message in Current');
  expect(html).not.toContain('Reply');
  expect(html).not.toContain('<button');
});

it('shows an inline Load earlier turns divider for long previews and uses alert semantics on errors', () => {
  const messages = Array.from({ length: 65 }, (_, index) => ({
    id: `m-${index + 1}`,
    threadId: 'Long',
    from: index % 2 ? 'scout' : 'user',
    to: index % 2 ? 'user' : 'scout',
    runId: null,
    cardId: 'job',
    createdAt: new Date(Date.UTC(2026, 5, 3, 16, index)).toISOString(),
    content: `Fictional turn ${index + 1}`,
  }));
  const longData = { ...data, messages } as unknown as Snapshot;
  const firstPage = localHistoryPage(longData, 'Long', null);
  expect(firstPage.total).toBe(65);
  expect(firstPage.items).toHaveLength(50);
  expect(firstPage.older).toBe('m-1');

  const html = renderToStaticMarkup(
    createElement(EarlierHistory, { data: longData, thread: 'Long' }),
  );
  expect(html).toContain('Load earlier turns');
  expect(html).toContain('Fictional turn 65');
  expect(html).not.toContain('Fictional turn 1</p>');
  expect(html).not.toContain('Newer');

  const divider = renderToStaticMarkup(
    HistoryDivider({
      busy: true,
      error: 'Could not load earlier turns. Try again.',
      onClick: () => {},
      children: 'Loading earlier turns…',
    }),
  );
  expect(divider).toContain('aria-disabled="true"');
  expect(divider).toContain('role="alert"');
  expect(divider).toContain('Could not load earlier turns. Try again.');
});

it('bridges entries that slide off a moving window after earlier turns have loaded', () => {
  const item = (index: number) => ({
    kind: 'message' as const,
    id: `m-${index}`,
    createdAt: new Date(Date.UTC(2026, 5, 3, 16, index)).toISOString(),
    message: {
      id: `m-${index}`,
      threadId: 'Long',
      from: 'scout',
      to: 'user',
      runId: null,
      cardId: 'job',
      createdAt: new Date(Date.UTC(2026, 5, 3, 16, index)).toISOString(),
      content: `Turn ${index}`,
    },
  });
  const earlier = [item(1), item(2)];
  const prevPage = [item(3), item(4), item(5)];
  const nextPage = [item(4), item(5), item(6)];
  expect(bridgeSlidItems(earlier, prevPage, nextPage).map((entry) => entry.id)).toEqual([
    'm-1',
    'm-2',
    'm-3',
  ]);
  expect(bridgeSlidItems(earlier, prevPage, prevPage)).toBe(earlier);
  expect(bridgeSlidItems([], prevPage, nextPage)).toEqual([]);
});
