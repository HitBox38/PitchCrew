import type { Snapshot } from '@pitchcrew/core';
import { stageCounts } from '@/board-stages.ts';
import { matchesJobQuery } from '@/BoardPage/helpers.ts';
import type { JobList } from './useJobList.ts';

export const StageCounts = ({
  jobs,
  cards,
  rail,
}: {
  jobs: JobList;
  cards: Snapshot['cards'];
  rail?: boolean;
}) => {
  const counts = stageCounts(
    jobs.query ? cards.filter((card) => matchesJobQuery(card, jobs.query)) : cards,
  );
  const stages = [
    { id: 'all', label: 'All open', count: counts.open },
    ...counts.stages,
    { id: 'closed', label: 'Closed', count: counts.closed },
  ];
  return (
    <fieldset aria-label="Jobs by stage" className="tw-stage-counts">
      {rail && <legend>Stage</legend>}
      {stages.map(({ id, label, count }) => (
        <button
          type="button"
          key={id}
          aria-pressed={jobs.filter === id}
          disabled={!!jobs.bulk.progress}
          onClick={() => jobs.change(id)}
        >
          {label} <span>{count}</span>
        </button>
      ))}
    </fieldset>
  );
};
