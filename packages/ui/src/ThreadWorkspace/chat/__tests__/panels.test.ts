import { expect, it, vi } from 'vitest';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { protectJobLink, threadBrowser } from '../panels.ts';

const view = (pane: ChatViewModel['pane'], dialog: ChatViewModel['dialog'] = null) => ({
  pane,
  dialog,
  browserPanel: {
    open: true,
    show: vi.fn(),
    hide: vi.fn(),
  } as unknown as ChatViewModel['browserPanel'],
  setPane: vi.fn(),
  setDialog: vi.fn(),
});

it('parks the browser while inspecting a job, including automatic and explicit reveals', () => {
  const chat = view('conversation');
  const parked = threadBrowser(chat, true);
  expect(parked.open).toBe(false);
  parked.show();
  expect(chat.browserPanel.show).not.toHaveBeenCalled();
  expect(chat.browserPanel.hide).not.toHaveBeenCalled();
  expect(threadBrowser(chat, false).open).toBe(true);
  chat.browserPanel.open = false;
  expect(threadBrowser(chat, false).open).toBe(false);
});

it.each(['runtime', 'manage', 'defaults', 'packet', 'memory', 'new'] as const)(
  'parks the page while the %s panel is showing',
  (dialog) => {
    const chat = view('conversation', dialog);
    const panel = threadBrowser(chat, false);
    expect(panel.open).toBe(false);
    panel.show();
    expect(chat.setDialog).toHaveBeenCalledWith(null);
    // The leave guard can delay a close or reject it entirely.
    expect(threadBrowser(chat, false).open).toBe(false);
    expect(chat.browserPanel.hide).not.toHaveBeenCalled();
  },
);

it('switches away from Crew before revealing the browser', () => {
  const chat = view('work');
  const panel = threadBrowser(chat, false);
  expect(panel.open).toBe(false);
  panel.show();
  expect(chat.setPane).toHaveBeenCalledWith('conversation');
  expect(chat.browserPanel.show).toHaveBeenCalledOnce();
});

it('blocks job changes from an already open editor but still allows other actions', async () => {
  const action = vi.fn().mockResolvedValue(true);
  const guarded = protectJobLink({ thread: 'writer', action });
  const path = '/conversations/writer';
  for (const cardId of [null, 'different-job']) {
    await expect(guarded(path, 'PUT', { cardId })).rejects.toThrow('Close job tools');
  }
  expect(action).not.toHaveBeenCalled();
  await guarded(path, 'PUT', { notifyAll: false });
  await guarded('/messages', 'POST', { cardId: 'job' });
  expect(action).toHaveBeenCalledTimes(2);
});
