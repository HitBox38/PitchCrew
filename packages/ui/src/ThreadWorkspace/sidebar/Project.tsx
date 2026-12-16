import type { ReactNode } from 'react';
import { ProjectThreads } from './ProjectThreads.tsx';
import { ChevronRight, MessagesSquare } from 'lucide-react';
import type { ThreadRow } from '../threads.ts';
import { useProjectOpen } from './state.ts';
import './project.css';

interface Props {
  row: ThreadRow;
  selected: boolean;
  active?: string;
  /** In results, the search they answer: projects open so the matching threads show. */
  reveal?: string;
  /** The heading, told whether the project shows its threads. */
  children: (open: boolean) => ReactNode;
  onOpen?: () => void;
}

/** A standalone chat is a plain heading; only a job folds over its threads. */
export const Project = (props: Props) =>
  props.row.card ? (
    <JobProject {...props} card={props.row.card} />
  ) : (
    <div className="tw-project-heading" data-chat="">
      <MessagesSquare className="tw-glyph" aria-hidden="true" size={14} />
      {props.children(false)}
    </div>
  );

const JobProject = ({
  row,
  card,
  selected,
  active,
  reveal,
  children,
  onOpen,
}: Props & { card: NonNullable<ThreadRow['card']> }) => {
  const { threads, key } = row;
  const { open, toggle } = useProjectOpen(
    key,
    selected || (reveal !== undefined && threads.length > 0),
    selected ? (active ?? 'new') : undefined,
    reveal,
  );
  const label = card.company + ' · ' + card.title;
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
        <ProjectThreads
          row={row}
          selected={selected}
          active={active}
          reveal={reveal !== undefined}
          onOpen={onOpen}
        />
      )}
    </section>
  );
};
