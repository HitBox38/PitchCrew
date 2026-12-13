import type { ChatViewModel, ChatViewProps } from '@/ChatView/types.ts';

// Native guests live outside the workspace stacking context. Closing the surface parks the
// guest without dismissing the underlying browser preference or surrendering control.
export const threadBrowser = (
  {
    browserPanel,
    pane,
    dialog,
    setPane,
    setDialog,
  }: Pick<ChatViewModel, 'browserPanel' | 'pane' | 'dialog' | 'setPane' | 'setDialog'>,
  inspecting: boolean,
) => ({
  ...browserPanel,
  open: browserPanel.open && !inspecting && pane === 'conversation' && !dialog,
  show: () => {
    if (inspecting) return;
    if (pane === 'work') setPane('conversation');
    if (dialog) setDialog(null);
    browserPanel.show();
  },
});

// A job picker or conversation editor may already be open when the inspector appears.
// Reject the update in place so neither form loses unsaved input.
export const protectJobLink =
  ({ action, thread }: Pick<ChatViewProps, 'thread' | 'action'>): ChatViewProps['action'] =>
  (path, method, body, ...options) => {
    if (
      path === `/conversations/${thread}` &&
      method === 'PUT' &&
      body &&
      typeof body === 'object' &&
      'cardId' in body
    ) {
      return Promise.reject(new Error('Close job tools before changing the conversation’s job.'));
    }
    return action(path, method, body, ...options);
  };
