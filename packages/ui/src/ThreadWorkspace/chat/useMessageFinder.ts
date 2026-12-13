import { threadOverlayOpen } from '../overlays.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { focusAfterReveal, questionReturnFocus } from '@/UserQuestions/focus.ts';
export const useMessageFinder = () => {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    focusAfterReveal(questionReturnFocus);
  }, []);
  const show = useCallback(() => {
    setOpen(true);
    // Let the menu return focus to its trigger before handing it to the search field.
    requestAnimationFrame(() => {
      const field = input.current;
      if (
        !field?.isConnected ||
        !field.offsetWidth ||
        field.closest('[inert], [aria-hidden="true"]')
      )
        return;
      field.focus({ preventScroll: true });
      field.select();
    });
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        event.target instanceof Element &&
        event.target.closest('.tc-find')
      ) {
        event.stopPropagation();
        close();
        return;
      }
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'f'
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role=dialog], .agent-browser-panel')
      )
        return;
      if (
        event.target !== document.body &&
        event.target instanceof Element &&
        !event.target.closest('.tc-lane, .tc-tools')
      )
        return;
      if (threadOverlayOpen() || !document.querySelector<HTMLElement>('.tc-lane')?.offsetWidth)
        return;
      event.preventDefault();
      show();
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [show, close]);
  return { open, input, show, close };
};
