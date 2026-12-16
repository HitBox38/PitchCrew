import { Button } from '@pitchcrew/design-system/button';
import { useThreadFrame } from '../context.ts';
import { useSidebarState, type Narrowing, type Scope } from './state.ts';

/** Says what the list is showing and why, and offers the one step back to everything. */
export const ListStatus = ({
  count,
  flat,
  scope,
  narrowing,
  query,
  stale,
  error,
  total,
  clear,
}: {
  count: number;
  flat: boolean;
  scope: Scope;
  narrowing?: Narrowing;
  query: string;
  stale: boolean;
  error: string;
  total: number;
  clear: () => void;
}) => {
  const { app, create } = useThreadFrame();
  const setScope = useSidebarState((state) => state.setScope);
  if (!total)
    return (
      <div className="tw-list-empty">
        <p>No jobs or chats yet.</p>
        <Button size="sm" onClick={() => app.setAdd(true)}>
          Add a job
        </Button>
        <Button size="sm" variant="ghost" onClick={() => create()}>
          Start a chat
        </Button>
      </div>
    );
  // A search covers everything; browsing and narrowing keep the chosen scope, and say so.
  const kept = !query && scope !== 'All' ? scope.toLowerCase() : '';
  const scoped = !flat && !!kept;
  const empty = !count
    ? query
      ? 'No threads match “' + query + '”.'
      : narrowing === 'Unread'
        ? kept
          ? 'No unread ' + kept + '.'
          : 'You’re all caught up.'
        : narrowing
          ? kept
            ? 'No ' + kept + ' need you right now.'
            : 'Nothing needs you right now.'
          : 'No ' + kept + ' yet.'
    : null;
  return (
    <>
      {error && (
        <p role="alert" className="tw-list-note">
          {error}
        </p>
      )}
      {(flat || scoped) && (
        <div className="tw-results">
          <output aria-busy={stale || undefined}>
            {scoped
              ? 'Showing ' + scope.toLowerCase()
              : [count === 1 ? '1 thread' : count + ' threads', narrowing, kept && scope + ' only']
                  .filter(Boolean)
                  .join(' · ')}
            {stale && query ? <span className="tw-searching"> · Searching messages…</span> : null}
          </output>
          <button type="button" onClick={scoped ? () => setScope('All') : clear}>
            {scoped ? 'Show all' : 'Clear'}
          </button>
        </div>
      )}
      {empty && !stale && <p className="tw-list-note">{empty}</p>}
    </>
  );
};
