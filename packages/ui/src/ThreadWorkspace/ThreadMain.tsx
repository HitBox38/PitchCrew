import { Suspense, useState } from 'react';
import { Outlet } from '@tanstack/react-router';
import { HeaderSlots } from '@/App/header-slots.ts';
import { StartupReady } from '@/Analytics/components/StartupReady.tsx';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { PanelLoadBoundary } from '@/LoadRecovery/index.tsx';
import { useThreadFrame } from './context.ts';
import { ThreadTitle } from './ThreadTitle.tsx';
import { JobControls } from './jobs/JobControls.tsx';
import { ThreadQueue } from './ThreadQueue.tsx';
import { JobSummary } from './jobs/JobSummary.tsx';

const Inspector = retryableLazy(() => import('./jobs/Inspector.tsx'), 'Inspector');
export const ThreadMain = () => {
  const { app, body, draft, card, section, showDetails, browser, settings, queue, inspect } =
    useThreadFrame();
  const [fact, setFact] = useState<HTMLSpanElement | null>(null);
  const [segment, setSegment] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [primary, setPrimary] = useState<HTMLDivElement | null>(null);
  const [mobileTitle, setMobileTitle] = useState<HTMLDivElement | null>(null);
  const targets = {
    fact,
    segment,
    actions,
    primary,
    mobilePrimary: primary,
    mobileTitle,
    dedicated: false,
  };
  return (
    <HeaderSlots.Provider value={targets}>
      <main id="main" tabIndex={-1} className="tw-main" data-settings={settings || undefined}>
        <header className="tw-bar">
          <ThreadTitle />
          <div ref={setMobileTitle} className="tw-slot" />
          <span ref={setFact} className="tw-fact" />
          <div ref={setSegment} className="tw-slot" />
          <div className="tw-tools">
            <div ref={setActions} className="tw-slot" />
            <div ref={setPrimary} className="tw-slot" />
            <JobControls />
          </div>
        </header>
        {app.error && (
          <p role="alert" className="error-banner">
            Lost connection to the local daemon. {app.error}
          </p>
        )}
        <div ref={body} className="tw-body">
          <div className="tw-lane">
            <Suspense fallback={<output className="tw-empty">Opening…</output>}>
              <Outlet />
              <StartupReady />
            </Suspense>
            {queue && (card || app.view === 'chat' || draft) && <ThreadQueue />}
          </div>
          {card && section ? (
            <PanelLoadBoundary subject="Job tools" onClose={() => inspect(null)}>
              <Suspense fallback={<output>Opening job…</output>}>
                <Inspector key={card.id} card={card} initialSection={section} />
              </Suspense>
            </PanelLoadBoundary>
          ) : card && showDetails && !browser ? (
            <JobSummary card={card} />
          ) : null}
        </div>
      </main>
    </HeaderSlots.Provider>
  );
};
