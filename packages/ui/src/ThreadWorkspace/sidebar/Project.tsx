import type { ReactNode } from 'react';
import { ProjectThread } from './ProjectThread.tsx';
import { ChevronRight, MessagesSquare } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import type { ThreadRow } from '../threads.ts';
import { useProjectOpen } from './state.ts';
import './project.css';

export const Project = ({
  row,
  selected,
  active,
  reveal = false,
  children,
  onOpen,
}: {
  row: ThreadRow;
  selected: boolean;
  active?: string;
  /** Results open their projects so the matching threads show. */
  reveal?: boolean;
  /** The heading, told whether the project shows its threads. */
  children: (open: boolean) => ReactNode;
  onOpen?: () => void;
}) => {
  const { card, threads, key } = row;
  const { open, toggle } = useProjectOpen(
    key,
    selected || (reveal && threads.length > 0),
    selected ? (active ?? 'new') : undefined,
    reveal,
  );
  if (!card)
    return (
      <div className="tw-project-heading" data-chat="">
        <MessagesSquare className="tw-glyph" aria-hidden="true" size={14} />
        {children(false)}
      </div>
    );
  const label = card.company + ' · ' + card.title;
  const current = threads.filter(({ conversation }) => !conversation.archived);
  const settled = threads.filter(({ conversation }) => conversation.archived);
  const link = (item: ThreadRow['threads'][number]) => (
    <ProjectThread
      key={item.conversation.id}
      item={item}
      active={active === item.conversation.id}
      asks={row.asks.filter((ask) => ask.threadId === item.conversation.id)}
      onOpen={onOpen}
    />
  );
  return (
    <section className="tw-project" aria-label={label} data-many={threads.length > 1 || undefined}>
      <div className="tw-project-heading">
        <button
          type="button"
          className="tw-fold"
          aria-expanded={open}
          aria-label={'Threads for ' + label}
          title={threads.length === 1 ? '1 thread' : threads.length + ' threads'}
          onClick={toggle}
        >
          <ChevronRight size={14} />
        </button>
        {children(open)}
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
              defaultOpen={reveal || settled.some(({ conversation }) => conversation.id === active)}
            >
              <CollapsibleTrigger className="tw-settled">
                <ChevronRight size={12} />
                Settled ({settled.length})
              </CollapsibleTrigger>
              <CollapsibleContent>{settled.map(link)}</CollapsibleContent>
            </Collapsible>
          )}
          {!current.length && !settled.length && !selected && (
            <span className="tw-list-note">No threads yet.</span>
          )}
        </div>
      )}
    </section>
  );
};
