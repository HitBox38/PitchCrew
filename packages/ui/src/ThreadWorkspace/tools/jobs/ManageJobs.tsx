import { JobNavigation } from './JobNavigation.tsx';
import { useState } from 'react';
import { BriefcaseBusiness } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { WorkspaceHeaderPrimary } from '@/App/components/WorkspaceHeaderSlots.tsx';
import { AddJobMenu } from '@/BoardPage/components/AddJobMenu.tsx';
import { BoardJobMenus } from '@/BoardPage/components/JobActionsMenu/index.tsx';
import { DeleteJobDialog } from '@/BoardPage/components/DeleteJobDialog.tsx';
import { useBoardJobMutations } from '@/BoardPage/hooks/useBoardJobMutations.ts';
import { canDragJob } from '@/BoardPage/helpers.ts';
import { ImportApplications } from '@/ImportApplications/index.tsx';
import { useThreadFrame } from '../../context.ts';
import { ToolEmpty } from '../ToolEmpty.tsx';
import { useJobList } from './useJobList.ts';
import { Filters } from './Filters.tsx';
import { JobRow } from './JobRow.tsx';
import { FitActions } from './FitActions.tsx';
import './jobs.css';

export const ManageJobs = () => {
  const {
    app: { data, openCard, working, setAdd, act },
  } = useThreadFrame();
  const jobs = useJobList();
  const { moveJob, requestDelete, deletingCard, closeDelete, confirmDelete } =
    useBoardJobMutations();
  const [importing, setImporting] = useState(false);
  return (
    <>
      <WorkspaceHeaderPrimary>
        <AddJobMenu add={() => setAdd(true)} importApplications={() => setImporting(true)} />
      </WorkspaceHeaderPrimary>
      {data.cards.length ? (
        <section aria-label="Manage jobs" className="tw-manager">
          <Filters jobs={jobs} />
          <JobNavigation jobs={jobs} />
          <div className="tw-tool-scroll" key={jobs.filter + ':' + jobs.query}>
            <BoardJobMenus {...{ data, openCard, moveJob, requestDelete }} disabled={working}>
              <ul aria-label="Job threads" className="tw-job-list">
                {jobs.page.map((row) => (
                  <JobRow key={row.card.id} {...{ row, jobs, working }} />
                ))}
              </ul>
            </BoardJobMenus>
            {jobs.count > jobs.page.length ? (
              <Button variant="ghost" size="sm" onClick={jobs.more}>
                Show more · {jobs.count - jobs.page.length} remaining
              </Button>
            ) : null}
            {jobs.onlyClosed ? (
              <ToolEmpty icon={BriefcaseBusiness} title="All jobs are closed">
                <Button variant="ghost" size="sm" onClick={() => jobs.change('closed')}>
                  Show closed jobs
                </Button>
              </ToolEmpty>
            ) : !jobs.count ? (
              <ToolEmpty icon={BriefcaseBusiness} title="No matching jobs">
                <Button variant="ghost" size="sm" onClick={jobs.reset}>
                  Show all open jobs
                </Button>
              </ToolEmpty>
            ) : null}
          </div>
          <FitActions jobs={jobs} />
        </section>
      ) : (
        <ToolEmpty icon={BriefcaseBusiness} title="Add your first job">
          <p>Start a thread from a job post or import applications you already track.</p>
          {data.demoAvailable ? (
            <Button
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() =>
                act('/examples', 'POST', undefined, 'Loaded example jobs (demo runtime)')
              }
            >
              Load example jobs
            </Button>
          ) : null}
        </ToolEmpty>
      )}
      <ImportApplications open={importing} onClose={() => setImporting(false)} />
      <DeleteJobDialog
        card={deletingCard}
        working={working}
        disabled={working || !!(deletingCard && !canDragJob(deletingCard, data))}
        close={closeDelete}
        confirm={() => void confirmDelete()}
      />
    </>
  );
};
