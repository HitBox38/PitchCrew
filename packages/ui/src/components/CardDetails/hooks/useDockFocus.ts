import { useEffect, useRef } from 'react';

/**
 * Answer here unmounts as the answer panel opens, and the form may still be loading, so focus
 * moves to the panel's Hide control, then back to Answer here when the panel folds away.
 */
export const useDockFocus = (open: boolean) => {
  const hide = useRef<HTMLButtonElement>(null);
  const answer = useRef<HTMLButtonElement>(null);
  const opened = useRef(open);
  useEffect(() => {
    if (opened.current === open) return;
    opened.current = open;
    const active = document.activeElement;
    const panel = hide.current?.closest('.job-dock-panel');
    // Only focus that was lost or left in the closing panel moves; elsewhere it stays put.
    if (!active || active === document.body || (!open && panel?.contains(active)))
      (open ? hide : answer).current?.focus();
  }, [open]);
  return { hide, answer };
};
