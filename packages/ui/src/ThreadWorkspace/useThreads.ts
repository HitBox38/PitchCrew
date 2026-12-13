import { returnToPanelControl } from './panel-focus.ts';
import { useParams, useSearch, useLocation } from '@tanstack/react-router';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { deskRecords } from '@/HomePage/records.ts';
import { useThreadRows } from './useThreadRows.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useConversationActions } from '@/ConversationNavigation/hooks/useConversationActions.ts';
import { useBrowserPresenceField } from '@/DesktopBrowserHost/presence.ts';
import type { JobSection } from '@/components/CardDetails/types.ts';
import type { ReadyWorkspaceProps } from '@/App/types.ts';
import type { ThreadRow } from './threads.ts';

declare module '@tanstack/react-router' {
  interface HistoryState {
    threadInspector?: string;
  }
}

export const useThreads = (app: ReadyWorkspaceProps) => {
  const { data, view, attention, navigate, router, selectedId, setSelectedId } = app;
  const { thread } = useParams({ strict: false });
  const search = useSearch({ strict: false });
  const location = useLocation();
  const settings =
    !!view && ['settings', 'skills', 'profile', 'routines', 'insights'].includes(view);
  const { setOpenMobile } = useSidebar();
  const [jobNav, setJobNav] = useState<HTMLDivElement | null>(null);
  const previous = useRef<typeof location | null>(null);
  useEffect(() => {
    setOpenMobile(false);
    if (
      !settings &&
      !['/pipeline', '/settings', '/skills', '/profile', '/routines', '/insights'].includes(
        location.pathname,
      )
    )
      previous.current = location;
  }, [location, settings, setOpenMobile]);
  const back = () => {
    const last = previous.current;
    if (last?.pathname === '/') void navigate({ to: '/', search: last.search });
    else if (last) void router.navigate({ href: last.href });
    else app.go('home');
  };
  const { rows, source } = useThreadRows(data, attention);
  const chat =
    view === 'chat'
      ? data.conversations?.find((item) => item.id === thread && !item.deletedAt)
      : undefined;
  const draft = view === 'home' && !!search.draft;
  const job = view === 'home' ? search.job : chat?.cardId;
  const current =
    rows.find((row) => job && row.card?.id === job) ??
    (chat ? rows.find((row) => row.preferred?.id === chat.id) : undefined);
  const card = current?.card;
  const create = (cardId?: string, agent?: string) =>
    void navigate({ to: '/', search: { draft: true, job: cardId, agent } });
  const open = useCallback(
    (row: ThreadRow, threadInspector?: string) => {
      const state = threadInspector ? { threadInspector } : undefined;
      if (row.preferred)
        return navigate({ to: '/chat/$thread', params: { thread: row.preferred.id }, state });
      return navigate({ to: '/', search: { job: row.card?.id }, state });
    },
    [navigate],
  );
  const [inspector, setInspector] = useState<{ id: string; section: JobSection } | null>(null);
  const inspectedId = inspector?.id;
  useEffect(() => {
    if (inspectedId) return () => deskRecords.release(inspectedId);
  }, [inspectedId]);
  const closeJob = useRef<HTMLButtonElement>(null);
  const [showDetails, setDetails] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState(false);
  const browser = useBrowserPresenceField('panelOpen');
  const section = inspector?.id === card?.id ? inspector?.section : undefined;
  const toggleQueue = () => {
    // A full-width inspector covers the thread lane. Honor the same route blockers
    // as opening the waiting line from Workspace tools.
    if (
      section &&
      (body.current?.querySelector<HTMLElement>('.tw-lane')?.offsetWidth === 0 ||
        body.current?.querySelector('.tw-inspector[data-full]'))
    )
      app.go('queue');
    else {
      if (queue && body.current?.querySelector('.tw-queue:focus-within'))
        returnToPanelControl('Queue drawer');
      setQueue((open) => !open);
    }
  };
  const inspect = (next: JobSection | null) =>
    setInspector(next && card ? { id: card.id, section: next } : null);
  const selectedSection = useWorkspaceStore((state) => state.selectedJobSection);
  // Previous destinations (notifications, command links and decision forms) request a job
  // through the store. Resolve it once, through router blockers, then focus its inspector.
  useEffect(() => {
    if (!selectedId) return;
    setSelectedId(null);
    const row = rows.find((row) => row.card?.id === selectedId);
    if (!row) return deskRecords.release(selectedId);
    const reveal = () => setInspector({ id: selectedId, section: selectedSection });
    if (card?.id === selectedId) return reveal();
    // A cancelled navigation can settle on a later commit to the same job.
    // Only its own history entry may bring up the requested inspector.
    const request = crypto.randomUUID();
    const release = () => deskRecords.release(selectedId);
    void open(row, request).then(() => {
      const target = router.state.location;
      const reached =
        target.search.job === selectedId ||
        row.conversations.some((c) => target.pathname === '/chat/' + c.id);
      if (reached && target.state.threadInspector === request) reveal();
      else if (!reached || !target.state.threadInspector) release();
    }, release);
  }, [selectedId, selectedSection, setSelectedId, rows, card?.id, open, router]);
  const [lastId, setLastId] = useState(card?.id);
  if (card?.id !== lastId) {
    setLastId(card?.id);
    if (inspector && inspector.id !== card?.id) setInspector(null);
  }
  const actions = useConversationActions();
  return {
    app,
    rows,
    source,
    current,
    chat,
    card,
    job,
    draft,
    agent: search.agent,
    thread,
    run: search.run,
    settings,
    jobNav,
    setJobNav,
    back,
    create,
    open,
    inspect,
    closeJob,
    section,
    inspection: inspector,
    body,
    toggleQueue,
    showDetails,
    setDetails,
    browser,
    queue,
    setQueue,
    actions,
  };
};
