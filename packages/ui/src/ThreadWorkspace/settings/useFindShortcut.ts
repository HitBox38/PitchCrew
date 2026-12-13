import { useEffect } from 'react';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import { typing } from '@/shortcuts.ts';

import { threadOverlayOpen } from '../overlays.ts';
export { threadOverlayOpen as settingsOverlayOpen } from '../overlays.ts';

/** The mobile sheet mounts its own lazy navigation chunk on first use. */
const focusWhenReady = () => {
  const focus = () => {
    const input = document.querySelector<HTMLInputElement>('#thread-settings-search input');
    if (!input || input.closest('[inert]')) return false;
    input.focus();
    input.select();
    return true;
  };
  const observer = new MutationObserver(() => {
    if (focus()) observer.disconnect();
  });
  const frame = requestAnimationFrame(() => {
    if (!focus())
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['inert'],
      });
  });
  const deadline = window.setTimeout(() => observer.disconnect(), 4000);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.clearTimeout(deadline);
  };
};

export const useFindShortcut = () => {
  const sidebar = useSidebar();
  const { reveal } = useStableCallbacks({
    reveal: () => {
      if (sidebar.isMobile) sidebar.setOpenMobile(true);
      else if (!sidebar.open) sidebar.setOpen(true);
    },
  });
  useEffect(() => {
    let cancel: (() => void) | undefined;
    const find = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.isComposing ||
        event.defaultPrevented ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey ||
        event.repeat
      )
        return;
      if (typing(event.target) || threadOverlayOpen()) return;
      event.preventDefault();
      cancel?.();
      reveal();
      cancel = focusWhenReady();
    };
    window.addEventListener('keydown', find);
    return () => {
      window.removeEventListener('keydown', find);
      cancel?.();
    };
  }, [reveal]);
};
