import { ChevronRight } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import type { ThreadRow } from '../threads.ts';
import { ProjectThread } from './ProjectThread.tsx';

/** A job's threads: a new draft, the current threads, then settled ones behind their own fold. */
export const ProjectThreads = ({
  row,
  selected,
  active,
  reveal = false,
  onOpen,
}: {
  row: ThreadRow;
  selected: boolean;
  active?: string;
  reveal?: boolean;
  onOpen?: () => void;
}) => {
  const current = row.threads.filter(({ conversation }) => !conversation.archived);
  const settled = row.threads.filter(({ conversation }) => conversation.archived);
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
  );
};
