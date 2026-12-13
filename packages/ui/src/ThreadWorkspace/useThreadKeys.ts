import { useEffect } from 'react';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import type { useThreads } from './useThreads.ts';
import { threadOverlayOpen } from './overlays.ts';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { typing } from '@/shortcuts.ts';

export const useThreadKeys = (frame: ReturnType<typeof useThreads>) => {
  const { toggleSidebar } = useSidebar();
  const { keyDown } = useStableCallbacks({
    keyDown: (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (
        event.key === 'Escape' &&
        frame.queue &&
        event.target instanceof Element &&
        event.target.closest('.tw-queue') &&
        !threadOverlayOpen()
      ) {
        event.preventDefault();
        frame.toggleQueue();
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const addJob = !mod && !event.altKey && key === 'n' && !typing(event.target);
      if (!mod && !event.altKey && !addJob && key !== '/') return;
      const numbered = mod && !event.altKey && !event.shiftKey && /^[1-4]$/.test(key);
      if (threadOverlayOpen()) {
        if (numbered) event.preventDefault();
        return;
      }
      if (addJob) frame.app.setAdd(true);
      else if (mod && key === 'k' && !event.shiftKey && !event.altKey)
        frame.app.setPaletteOpen(true);
      else if (numbered) {
        const destinations = ['home', 'pipeline', 'crew', 'profile'] as const;
        frame.app.go(destinations[Number(key) - 1]);
      } else if (mod && !event.altKey && !event.shiftKey && key === '\\') toggleSidebar();
      else if (mod && !event.altKey && key === 'n') {
        if (event.shiftKey) frame.app.setAdd(true);
        else frame.create();
      } else if (mod && key === ',' && !event.altKey && !event.shiftKey) frame.app.go('settings');
      else if (mod && key === 'j' && !event.altKey && !event.shiftKey) {
        if (frame.card || frame.draft || frame.app.view === 'chat') frame.toggleQueue();
        else frame.app.go('queue');
      } else if (
        event.altKey &&
        !mod &&
        !event.shiftKey &&
        !typing(event.target) &&
        (key === 'arrowup' || key === 'arrowdown')
      ) {
        const links = Array.from(
          document.querySelectorAll<HTMLAnchorElement>(
            '.tw-side:not([inert]) :is(.tw-link, a.tw-child)',
          ),
        ).filter(
          (link) =>
            link.offsetWidth &&
            !link.closest('.tw-project-heading:has([aria-expanded="true"]):has(+ .tw-children a)'),
        );
        if (!links.length) return;
        const index = links.findIndex((link) => link.hasAttribute('aria-current'));
        const next =
          links[
            index === -1 ? 0 : (index + (key === 'arrowup' ? -1 : 1) + links.length) % links.length
          ];
        next.click();
        next.focus();
      } else if (!mod && !event.altKey && key === '/' && !frame.settings && !typing(event.target)) {
        const input =
          document.getElementById('tw-job-search') ?? document.getElementById('tw-search');
        if (input && !input.closest('[inert]') && input.getBoundingClientRect().left >= 0)
          input.focus();
        else frame.app.setPaletteOpen(true);
      } else return;
      event.preventDefault();
    },
  });
  useEffect(() => {
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, [keyDown]);
};
