import { use } from 'react';
import type { WorkQueueView } from '@pitchcrew/core';
import type { useQueueActions } from '@/hooks/useQueueActions.ts';
import type { QueueMoves } from '@/QueuePage/types.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import { QueueDestination } from './QueueDestination.tsx';
import { Ellipsis, ListTree, Play, Pause, Plus } from 'lucide-react';
import { QueueActionContext } from '@/QueuePage/components/QueueActionScope.tsx';
import { QueueMoveItems } from '@/QueuePage/components/QueueOrderMenu.tsx';
import { QueueRunningItems } from '@/QueuePage/components/QueueRunningItems.tsx';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuGroup,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@pitchcrew/design-system/dropdown-menu';
type Props = {
  queue: WorkQueueView;
  model: ReturnType<typeof useQueueActions>;
  subject: string;
  moves?: QueueMoves;
  live: boolean;
  requests?: AttentionItem[];
  details: string;
  expanded: boolean;
  toggle: () => void;
};
export const QueueLineActions = (props: Props) => {
  const { model, subject, queue, moves, live, requests } = props;
  const { details, expanded, toggle } = props;
  const canPause = !queue.paused || !model.resumeBlocked;
  const open = use(QueueActionContext);
  const job = queue.cardId;
  const add = job && open ? () => open(job) : undefined;
  const reorder = moves && Object.values(moves).some(Boolean);
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" className="queue-menu-trigger" />}
        aria-label={'Queue actions for ' + subject}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={'Queue actions for ' + subject}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="max-w-60 truncate" title={subject}>
            {subject}
          </DropdownMenuLabel>
          {details && (
            <DropdownMenuItem onClick={toggle}>
              <ListTree />
              {expanded ? 'Hide ' : 'Show '}
              {details}
            </DropdownMenuItem>
          )}
          {add && (
            <DropdownMenuItem onClick={add}>
              <Plus />
              Queue job action
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        {reorder && (
          <>
            <DropdownMenuSeparator />
            <QueueMoveItems moves={moves} />
          </>
        )}
        {(live || canPause) && <DropdownMenuSeparator />}
        {live ? (
          <QueueRunningItems queue={queue} model={model} />
        ) : (
          canPause && (
            <DropdownMenuGroup>
              <DropdownMenuItem
                disabled={model.working}
                onClick={() => model.command(queue.paused ? 'resume' : 'pause')}
              >
                {queue.paused ? <Play /> : <Pause />}
                {queue.paused ? 'Resume queue' : 'Pause queue'}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          )
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div className="queue-row-actions">
      <QueueDestination requests={requests} subject={subject} open={model.open} />
      {add || live || canPause || details || reorder ? menu : null}
    </div>
  );
};
