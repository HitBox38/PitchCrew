import { useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ProjectThread } from './ProjectThread.tsx';
import { ChevronRight, Plus } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import type { ThreadRow } from '../threads.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import './project.css';

export const Project = ({
  row,
  selected,
  active,
  children,
  onOpen,
}: {
  row: ThreadRow;
  selected: boolean;
  active?: string;
  children: ReactNode;
  onOpen?: () => void;
}) => {
  const navigate = useNavigate();
  const [fold, setFold] = useState<{ active?: string; open: boolean }>();
  const { card, threads } = row;
  if (!card) return children;
  const open = fold && fold.active === active ? fold.open : selected || !!onOpen;
  const current = threads.filter(({ conversation }) => !conversation.archived);
  const settled = threads.filter(({ conversation }) => conversation.archived);
  const link = (item: ThreadRow['threads'][number]) => (
    <ProjectThread
      key={item.conversation.id}
      item={item}
      active={active === item.conversation.id}
      pending={row.asks.some((ask) => ask.threadId === item.conversation.id)}
      onOpen={onOpen}
    />
  );
  return (
    <section className="tw-project" aria-label={card.company + ' · ' + card.title}>
      <div className="tw-project-heading">
        <button
          type="button"
          className="tw-fold"
          aria-expanded={open}
          aria-label={'Threads for ' + card.company}
          onClick={() => setFold({ active, open: !open })}
        >
          <ChevronRight size={15} />
        </button>
        {children}
        <ThreadIcon
          icon={Plus}
          label={'New thread for ' + card.company}
          onClick={() => {
            onOpen?.();
            void navigate({ to: '/', search: { job: card.id, draft: true } });
          }}
        />
      </div>
      {open && (
        <div className="tw-children">
          {selected && !active && (
            <span className="tw-child" aria-current="page">
              New thread
            </span>
          )}
          {current.map(link)}

          {!!settled.length && (
            <Collapsible
              key={active}
              defaultOpen={
                !!onOpen || settled.some(({ conversation }) => conversation.id === active)
              }
            >
              <CollapsibleTrigger className="tw-settled">
                <ChevronRight size={12} />
                Settled ({settled.length})
              </CollapsibleTrigger>
              <CollapsibleContent>{settled.map(link)}</CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}
    </section>
  );
};
