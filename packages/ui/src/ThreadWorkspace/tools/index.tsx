import { Suspense } from 'react';
import { useMatches } from '@tanstack/react-router';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import './tools.css';

const tools = {
  home: retryableLazy(() => import('./needs/Needs.tsx'), 'Needs'),
  inbox: retryableLazy(() => import('./decisions/Decisions.tsx'), 'Decisions'),
  crew: retryableLazy(() => import('./crew/Agents.tsx'), 'Agents'),
  activity: retryableLazy(() => import('./Activity.tsx'), 'Activity'),
  queue: retryableLazy(() => import('./Queue.tsx'), 'Queue'),
  pipeline: retryableLazy(() => import('./jobs/ManageJobs.tsx'), 'ManageJobs'),
};

export const ThreadTools = () => {
  const view = useMatches({
    select: (matches) => matches.findLast((match) => match.staticData.view)?.staticData.view,
  });
  if (!view || !(view in tools)) return null;
  const Tool = tools[view as keyof typeof tools];
  return (
    <div className="tw-tool" key={view} data-tool={view}>
      <Suspense fallback={<output className="quiet p-4">Loading…</output>}>
        <Tool />
      </Suspense>
    </div>
  );
};
