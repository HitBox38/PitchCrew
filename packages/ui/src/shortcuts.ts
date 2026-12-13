import { useEffect, useLayoutEffect, useRef } from 'react';
/** Whether a key press belongs to text entry: a field, editable text or anything inside a form. */
export const typing = (target: EventTarget | null) => {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      !!target.closest('form, [data-shortcut-scope="input"]'))
  );
};
// Global shortcuts: ⌘K / Ctrl+K anywhere, single keys only when not typing or in a dialog.
export const useShortcuts = (handlers: { search: () => void; newJob: () => void } | null) => {
  const ref = useRef(handlers);
  useLayoutEffect(() => {
    ref.current = handlers;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!ref.current) return;
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        ref.current.search();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (typing(event.target) || document.querySelector('[role="dialog"]')) return;
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        ref.current.newJob();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
};

export const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl ';
