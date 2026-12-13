import { Project } from './Project.tsx';
import { memo, useEffect, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { RowOptions } from './RowOptions.tsx';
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
  now,
  onOpen,
  drag,
  grouped,
  index,
}: {
  selected: boolean;
  active?: string;
  row: ThreadRow;
  now: number;
  onOpen?: () => void;
  index?: number;
  grouped?: boolean;
  drag?: ReturnType<typeof import('./pin-order.ts').usePinnedRows>['drag'];
}) => {
  const { setOpenMobile } = useSidebar();
  const handlers = drag?.(row.key, index ?? 0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  const { card, scope, title, preferred } = row;
  const held = row.asks.some((item) => item.holdsSlot);
  const target = preferred?.id;
  const link = target
    ? { to: '/chat/$thread' as const, params: { thread: target } }
    : { to: '/' as const, search: { job: card?.id } };
  return (
    <Project active={active} row={row} selected={selected} onOpen={onOpen}>
      <div
        className="tw-row"
        ref={ref}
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
                activeProps={{ 'aria-current': selected && !card ? 'page' : undefined }}
                aria-current={selected && !card ? 'page' : undefined}
                {...handlers}
                title={[scope, title, held && 'Holding a slot', handlers?.title]
                  .filter(Boolean)
                  .join(' · ')}
                onClick={() => {
                  setOpenMobile(false);
                  onOpen?.();
                }}
              />
            }
          >
            <ThreadMeta row={row} now={now} grouped={grouped} />
            <span className="tw-row-name">
              {row.unread && <span className="sr-only">Unread </span>}
              {card ? scope : title}
            </span>
            {card || row.detail !== 'Direct' ? (
              <small>
                <span>{row.detail}</span>
              </small>
            ) : null}
          </ContextMenuTrigger>
          <ContextMenuContent aria-label="Thread actions">
            <RowMenu row={row} context />
          </ContextMenuContent>
        </ContextMenu>
        <RowOptions row={row} />
      </div>
    </Project>
  );
};
export const ThreadLink = memo(Row, deepEqual);
