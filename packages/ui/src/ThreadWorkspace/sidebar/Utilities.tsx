import { Link } from '@tanstack/react-router';
import {
  Settings,
  BriefcaseBusiness,
  ListOrdered,
  Activity,
  Users,
  Inbox,
  PanelsTopLeft,
  ChevronDown,
  MessageSquarePlus,
} from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@pitchcrew/design-system/dropdown-menu';
import { AppUpdates } from '@/AppUpdates/index.tsx';
import { useThreadFrame } from '../context.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import { modKey } from '@/shortcuts.ts';
import { useSidebar } from '@pitchcrew/design-system/sidebar';

export const Utilities = () => {
  const {
    app: { view, go, attention },
    draft,
    create,
    job,
  } = useThreadFrame();
  const { setOpenMobile } = useSidebar();
  return (
    <footer className="tw-utilities">
      <div className="tw-desk-row">
        <Link
          className="tw-desk"
          title={attention.length === 1 ? '1 item waiting' : attention.length + ' items waiting'}
          activeOptions={{ exact: true }}
          activeProps={{ 'aria-current': view === 'home' && !draft && !job ? 'page' : undefined }}
          data-selected={(view === 'home' && !draft && !job) || undefined}
          to="/"
          aria-current={view === 'home' && !draft && !job ? 'page' : undefined}
          onClick={() => setOpenMobile(false)}
        >
          <Inbox size={15} />
          Needs you
          {!!attention.length && <strong className="needs-count">{attention.length}</strong>}
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label="Workspace"
                title="Workspace"
                variant="ghost"
                size="sm"
                className="tw-tool-menu"
              />
            }
          >
            <PanelsTopLeft aria-hidden="true" className="tw-menu-icon" />
            <span>Workspace</span> <ChevronDown size={13} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            <DropdownMenuItem onClick={() => create()}>
              <MessageSquarePlus />
              New standalone chat
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => go('pipeline')}>
              <BriefcaseBusiness />
              Manage jobs
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => go('crew')}>
              <Users />
              Crew
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => go('queue')}>
              <ListOrdered />
              Queue
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => go('activity')}>
              <Activity />
              Activity
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <AppUpdates />
        <ThreadIcon
          label="Settings"
          icon={Settings}
          hint={modKey + ','}
          className="settings-control"
          onClick={() => go('settings')}
        />
      </div>
    </footer>
  );
};
