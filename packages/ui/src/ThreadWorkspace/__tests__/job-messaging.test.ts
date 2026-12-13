import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Conversation, Snapshot } from '@pitchcrew/core';
import { changeComposer, composerState, useComposerStore } from '@/ChatView/composer-state.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import { useThreadFrame } from '../context.ts';
import { ThreadDraft } from '../draft/index.tsx';
import type { DraftModel } from '../draft/useDraft.ts';
import { buildThreads } from '../threads.ts';

vi.mock(import('@tanstack/react-router'), async (original) => ({
  ...(await original()),
  Link: () => createElement('a'),
}));
vi.mock('../context.ts', () => ({ useThreadFrame: vi.fn() }));
vi.mock('../draft/DraftActions.tsx', () => ({ DraftActions: () => null }));
vi.mock('../draft/JobTimeline.tsx', () => ({ JobTimeline: () => null }));
vi.mock('../draft/DraftComposer.tsx', () => ({
  DraftComposer: ({ model }: { model: DraftModel }) => composerState(model.draftKey).draft.text,
}));

const conversation = (id: string, kind: Conversation['kind']) =>
  ({
    id,
    kind,
    title: id,
    cardId: 'juniper',
    participants: ['writer'],
    updatedAt: '2026-01-02',
  }) as Conversation;

const frame = (conversations: Conversation[], requests: string[] = []) => {
  const data = {
    cards: [
      {
        id: 'juniper',
        state: 'lead',
        title: 'Designer',
        company: 'Juniper',
        updatedAt: '2026-01-01',
      },
    ],
    conversations,
    roles: [],
    runs: [],
    skills: [],
    messages: [],
  } as unknown as Snapshot;
  const asks = requests.map((threadId) => ({
    key: threadId,
    threadId,
    kind: 'failure',
    tone: 'rose',
  })) as AttentionItem[];
  const current = buildThreads(data, asks, {}).find((row) => row.card?.id === 'juniper')!;
  vi.mocked(useThreadFrame).mockReturnValue({
    current,
    card: current.card,
    app: { data },
  } as unknown as ReturnType<typeof useThreadFrame>);
  return current;
};

afterEach(() => useComposerStore.setState({ threads: {} }));

it.each(['agent_dm', 'history'] as const)(
  'keeps the first draft visible when %s arrives',
  (kind) => {
    const key = 'draft:juniper:';
    frame([]);
    changeComposer(key, 'Compare the role with my portfolio', []);
    const draft = () => renderToStaticMarkup(createElement(ThreadDraft));
    expect(draft()).toContain('Compare the role');
    const row = frame([conversation('crew', kind)], ['crew']);
    expect(row.preferred?.id).toBe('crew');
    expect(row.messageTarget).toBeUndefined();
    const page = draft();
    expect(page).toContain('Earlier conversations');
    expect(page).toContain('Failed request');
    expect(page).toContain('Compare the role');
    expect(page).not.toContain('Open job thread');
    expect(composerState('crew').kept).toHaveLength(0);
  },
);

it('preserves the exact request owner and selects only a writable message destination on this job', () => {
  const chats = [
    conversation('crew', 'agent_dm'),
    conversation('history', 'history'),
    { ...conversation('deleted', 'direct'), deletedAt: '2026-01-09' },
    { ...conversation('another', 'direct'), cardId: 'other' },
  ];
  expect(frame(chats).messageTarget).toBeUndefined();
  chats.push(conversation('personal', 'direct'), conversation('packet', 'application'));
  const row = frame(chats, ['crew', 'history', 'personal']);
  expect(row.preferred?.id).toBe('crew');
  expect(row.messageTarget?.id).toBe('personal');
  expect(frame(chats, ['history']).messageTarget?.id).toBe('packet');
  expect(frame(chats, ['personal']).messageTarget?.id).toBe('personal');
});

it('opens a fresh composer for another thread even when the job already has a writable chat', () => {
  const current = frame([conversation('personal', 'direct')]);
  expect(current.messageTarget?.id).toBe('personal');
  vi.mocked(useThreadFrame).mockReturnValue({ ...useThreadFrame(), draft: true });
  const page = renderToStaticMarkup(createElement(ThreadDraft));
  expect(page).toContain('aria-label="New thread"');
  expect(page).not.toContain('Open job thread');
  expect(page).not.toContain('Earlier conversations');
});
