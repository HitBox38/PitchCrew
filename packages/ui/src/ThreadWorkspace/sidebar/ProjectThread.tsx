import { Link } from '@tanstack/react-router';
import type { ThreadRow } from '../threads.ts';

export const ProjectThread = ({
  item,
  active,
  pending,
  onOpen,
}: {
  item: ThreadRow['threads'][number];
  active: boolean;
  pending: boolean;
  onOpen?: () => void;
}) => {
  const { conversation: c, agents, unread, working, waiting } = item;
  const state = pending
    ? 'Needs you'
    : working
      ? 'Working'
      : waiting
        ? 'Queued'
        : unread
          ? 'Unread'
          : null;
  return (
    <Link
      to="/chat/$thread"
      params={{ thread: c.id }}
      className="tw-child"
      title={c.title + ' · ' + agents}
      data-unread={unread || undefined}
      aria-current={active ? 'page' : undefined}
      onClick={onOpen}
    >
      <span>{c.title}</span>
      <small>
        {state ? state + ' · ' : ''}
        {agents}
      </small>
    </Link>
  );
};
