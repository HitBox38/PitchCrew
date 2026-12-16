import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { PanelLeft } from 'lucide-react';
import { viewTitles } from '@/AppSidebar/constants.ts';
import { settingsSections } from '@/SettingsPage/constants.ts';
import { Link, useSearch } from '@tanstack/react-router';
import { useThreadFrame } from './context.ts';

import { ThreadIcon } from './ThreadIcon.tsx';
import { focusList } from './sidebar/keys.ts';

export const ThreadTitle = () => {
  const { app, card, draft, chat, current, settings } = useThreadFrame();
  const { isMobile, open, toggleSidebar } = useSidebar();
  const { section } = useSearch({ strict: false });
  const { view } = app;
  const title =
    view === 'inbox'
      ? 'Decision history'
      : view === 'pipeline'
        ? 'Manage jobs'
        : view === 'settings'
          ? (settingsSections.find((s) => s.id === section)?.label ?? 'General')
          : (chat?.title ??
            (card && draft ? 'New thread' : card?.title) ??
            (draft || view === 'chat'
              ? 'New standalone chat'
              : view === 'home'
                ? 'Needs you'
                : view
                  ? viewTitles[view]
                  : 'Page not found'));
  const scope = settings
    ? 'Settings'
    : view === 'inbox'
      ? 'Needs you'
      : card && (chat || draft)
        ? card.company + ' · ' + card.title
        : (card?.company ??
          (chat
            ? current?.scope
            : !draft && view && ['home', 'crew', 'pipeline', 'queue', 'activity'].includes(view)
              ? 'Workspace'
              : undefined));
  return (
    <>
      {isMobile || !open ? (
        <ThreadIcon
          icon={PanelLeft}
          label="Show sidebar"
          onClick={() => {
            toggleSidebar();
            // The button leaves with the closed sidebar. Focus lands on the open thread.
            if (!isMobile) requestAnimationFrame(() => focusList('current'));
          }}
        />
      ) : null}
      <h1 className="tw-title" data-job={card ? true : undefined}>
        {view === 'inbox' ? (
          <Link to="/" className="tw-scope" aria-label="Back to Needs you">
            {scope}
          </Link>
        ) : scope ? (
          <span className="tw-scope">{scope}</span>
        ) : null}
        <span className="tw-title-copy" title={title}>
          {title}
        </span>
      </h1>
    </>
  );
};
