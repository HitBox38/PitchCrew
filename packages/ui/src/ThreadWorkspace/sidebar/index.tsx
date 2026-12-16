import { Suspense, useSyncExternalStore, type CSSProperties } from 'react';
import { Sidebar, useSidebar } from '@pitchcrew/design-system/sidebar';
import { ChevronLeft, ChevronRight, PanelLeft, Command } from 'lucide-react';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { useThreadFrame } from '../context.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import { ThreadList } from './ThreadList.tsx';
import { Utilities } from './Utilities.tsx';
import { Grip, usePanelSize } from '../resize.tsx';
import './sidebar.css';

const SettingsNav = retryableLazy(() => import('../settings/SettingsNav.tsx'), 'SettingsNav');

// Navigation entries change on push, replace and browser traversal, including
// history changes made outside these buttons. Avoid counting other sites' visits.
const observeNavigation = (notify: () => void) => {
  window.navigation.addEventListener('currententrychange', notify);
  return () => window.navigation?.removeEventListener('currententrychange', notify);
};
const hasForwardEntry = () =>
  window.navigation?.canGoForward ??
  (window.history.state?.__TSR_index ?? 0) + 1 < window.history.length;

export const ThreadSidebar = () => {
  const { app, settings, back, setJobNav } = useThreadFrame();
  const { open, toggleSidebar, isMobile } = useSidebar();
  const size = usePanelSize('sidebar', 256, 208, 640);
  const { history } = app.router;
  const canGoForward = useSyncExternalStore(
    typeof window !== 'undefined' && window.navigation ? observeNavigation : history.subscribe,
    hasForwardEntry,
    () => false,
  );
  return (
    <div className="tw-rail" style={{ '--sidebar-width': size.width + 'px' } as CSSProperties}>
      <Sidebar collapsible="offcanvas">
        <div className="tw-side" inert={!open && !isMobile}>
          <header>
            <ThreadIcon
              icon={PanelLeft}
              label="Hide sidebar"
              onClick={() => {
                toggleSidebar();
                // The hidden sidebar turns inert. Focus moves to the control that brings it back.
                if (!isMobile)
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLElement>('button[aria-label="Show sidebar"]')
                      ?.focus(),
                  );
              }}
            />
            <span className="tw-brand">Pitchcrew</span>
            <ThreadIcon
              icon={ChevronLeft}
              label="Back"
              disabled={!history.canGoBack()}
              onClick={() => history.back()}
            />
            <ThreadIcon
              icon={ChevronRight}
              label="Forward"
              disabled={!canGoForward}
              onClick={() => history.forward()}
            />
            <ThreadIcon
              icon={Command}
              label="Command palette"
              onClick={() => app.setPaletteOpen(true)}
            />
          </header>
          {settings ? (
            <Suspense fallback={<output>Opening settings…</output>}>
              <SettingsNav onBack={back} />
            </Suspense>
          ) : (
            <>
              {app.view === 'pipeline' && app.data.cards.length && open && !isMobile ? (
                <div ref={setJobNav} className="tw-job-nav" />
              ) : (
                <ThreadList />
              )}
              <Utilities />
            </>
          )}
        </div>
        {!isMobile && open && <Grip {...size} label="Resize sidebar" />}
      </Sidebar>
    </div>
  );
};
