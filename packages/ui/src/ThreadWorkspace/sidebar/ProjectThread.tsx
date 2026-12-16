import { Link } from '@tanstack/react-router';
import { Ellipsis } from 'lucide-react';
import type { AttentionItem } from '@/lib/attention.ts';
import { Button } from '@pitchcrew/design-system/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@pitchcrew/design-system/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@pitchcrew/design-system/dropdown-menu';
import type { ThreadRow } from '../threads.ts';
import { askStatus } from './status.ts';
import { ThreadMenu } from './ThreadMenu.tsx';

export const ProjectThread = ({
  item,
  active,
  asks,
  onOpen,
}: {
  item: ThreadRow['threads'][number];
  active: boolean;
  asks: readonly AttentionItem[];
  onOpen?: () => void;
}) => {
  const { conversation: c, agents, unread, working, waiting } = item;
  const status = askStatus(asks);
  const state = status?.label ?? (working ? 'Working' : waiting ? 'Queued' : null);
  const menu = { conversation: c, unread, busy: working || waiting || !!status };
  return (
    <div className="tw-child-row">
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <Link
              to="/chat/$thread"
              params={{ thread: c.id }}
              className="tw-child"
              title={c.title + ' · ' + agents}
              data-unread={unread || undefined}
              aria-current={active ? 'page' : undefined}
              onClick={onOpen}
            />
          }
        >
          <span>
            {unread && <span className="sr-only">Unread </span>}
            {c.title}
          </span>
          <small>
            {state && (
              <>
                <b data-tone={status ? (status.failed ? 'failed' : 'waiting') : undefined}>
                  {state}
                </b>
                {' · '}
              </>
            )}
            {agents}
          </small>
        </ContextMenuTrigger>
        <ContextMenuContent aria-label="Thread actions">
          <ThreadMenu {...menu} context />
        </ContextMenuContent>
      </ContextMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              id={'conversation-actions-' + c.id}
              variant="ghost"
              size="icon-sm"
              className="tw-options"
              aria-label={'Actions for ' + c.title}
            />
          }
        >
          <Ellipsis size={15} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <ThreadMenu {...menu} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};
