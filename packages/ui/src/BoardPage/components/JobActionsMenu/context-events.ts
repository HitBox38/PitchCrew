import type { KeyboardEvent, SyntheticEvent } from 'react';

export const jobMenuRow = (target: EventTarget | null | undefined) =>
  target instanceof Element ? target.closest<HTMLElement>('[data-board-job]') : null;

// Pass only card events to the trigger. Background events bubble to the workspace's own trigger.
export const onJob =
  <E extends SyntheticEvent>(handler?: (event: E) => void) =>
  (event: E) => {
    if (jobMenuRow(event.target)) handler?.(event);
  };

export const openKeyboardContext = (event: KeyboardEvent) => {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !jobMenuRow(target)) return;
  event.preventDefault();
  const { left, bottom } = target.getBoundingClientRect();
  target.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: left,
      clientY: bottom,
    }),
  );
};
