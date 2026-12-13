import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { useThreadFrame } from '../../context.ts';
import type { JobList } from './useJobList.ts';
import { ActivityFilter } from './Filters.tsx';
import { StageCounts } from './StageCounts.tsx';

// Switch the sidebar to filters while the single job list expands for bulk work.
export const JobNavigation = ({ jobs }: { jobs: JobList }) => {
  const {
    jobNav,
    app: { data },
    back,
  } = useThreadFrame();
  const stages = <StageCounts jobs={jobs} cards={data.cards} rail={!!jobNav} />;
  if (!jobNav) return stages;
  return createPortal(
    <nav aria-label="Manage job threads">
      <Button variant="ghost" className="tw-return" onClick={back}>
        <ArrowLeft /> Back to threads
      </Button>
      {stages}
      <ActivityFilter jobs={jobs} />
    </nav>,
    jobNav,
  );
};
