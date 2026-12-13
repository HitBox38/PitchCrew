import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { useThreadFrame } from '../../context.ts';
import { ThreadTools } from '../ThreadTools.tsx';

vi.mock('../../context.ts', () => ({ useThreadFrame: vi.fn() }));
vi.mock('@/App/components/WorkspaceHeaderSlots.tsx', () => ({
  WorkspaceHeaderActions: ({ children }: { children: ReactNode }) => children,
}));

const header = (job: boolean, available = true) => {
  vi.mocked(useThreadFrame).mockReturnValue({
    card: job ? { id: 'job' } : undefined,
  } as ReturnType<typeof useThreadFrame>);
  const chat = {
    thread: 'writer',
    pane: 'conversation',
    browserPanel: { available, open: false },
  } as ChatViewModel;
  return renderToStaticMarkup(createElement(ThreadTools, { chat, find: vi.fn() }));
};

it('keeps the native browser shortcut on standalone conversations with browser access', () => {
  expect(header(false)).toContain('aria-controls="agent-browser-panel"');
  expect(header(false, false)).not.toContain('aria-controls="agent-browser-panel"');
});

it('keeps only the conversation menu on job threads', () => {
  const html = header(true);
  expect(html).toContain('aria-label="Conversation options"');
  expect(html).not.toContain('aria-controls="agent-browser-panel"');
  expect(html).not.toContain('title="Crew work"');
});
