import { Project } from './Project.tsx';
import { memo } from 'react';
import { Link } from '@tanstack/react-router';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { RowActions } from './RowOptions.tsx';
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
} from '@pitchcrew/design-system/context-menu';
import { ThreadMeta } from './ThreadMeta.tsx';
import { deepEqual } from '@/lib/share-equal.ts';
import { type ThreadRow } from '../threads.ts';
import { RowMenu } from './RowMenu.tsx';

const Row = ({
  selected,
  active,
  row,
  onOpen,
  reveal,
  drag,
  index,
}: {
  selected: boolean;
  active?: string;
  row: ThreadRow;
  onOpen?: () => void;
  /** Set in results: the search and narrowing they answer. */
  reveal?: string;
  index?: number;
  drag?: ReturnType<typeof import('./pin-order.ts').usePinnedRows>['drag'];
}) => {
  const { setOpenMobile } = useSidebar();
  const handlers = drag?.(row.key, index ?? 0);
  const { card, scope, title, preferred } = row;
  const held = row.asks.some((item) => item.holdsSlot);
  const target = preferred?.id;
  const link = target
    ? { to: '/chat/$thread' as const, params: { thread: target } }
    : { to: '/' as const, search: { job: card?.id } };
  // A chat, or a job folded over its open thread, is itself the current page.
  const current = (open: boolean) => (selected && (!card || !open) ? ('page' as const) : undefined);
  const hint = [scope, title, row.runner && row.runner + ' is working', held && 'Holding a slot'];
  return (
    <Project active={active} row={row} selected={selected} reveal={reveal} onOpen={onOpen}>
      {(open) => (
        <div
          className="tw-row"
          data-current={selected || undefined}
          data-unread={row.unread || undefined}
        >
          <ContextMenu>
            <ContextMenuTrigger
              render={
                <Link
                  {...link}
                  data-thread={row.key}
                  className="tw-link"
                  activeOptions={{ exact: true }}
                  activeProps={{ 'aria-current': current(open) }}
                  aria-current={current(open)}
                  {...handlers}
                  title={[...hint, handlers?.title].filter(Boolean).join(' · ')}
                  onClick={() => {
                    setOpenMobile(false);
                    onOpen?.();
                  }}
                />
              }
            >
              <ThreadMeta row={row} />
            </ContextMenuTrigger>
            <ContextMenuContent aria-label="Thread actions">
              <RowMenu row={row} context onOpen={onOpen} />
            </ContextMenuContent>
          </ContextMenu>
          <RowActions row={row} onOpen={onOpen} />
        </div>
      )}
    </Project>
  );
};
export const ThreadLink = memo(Row, deepEqual);
