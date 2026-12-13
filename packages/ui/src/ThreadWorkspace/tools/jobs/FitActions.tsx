import { Button } from '@pitchcrew/design-system/button';
import { Checkbox } from '@pitchcrew/design-system/checkbox';
import { BulkResult } from '@/PipelineTable/components/BulkResult.tsx';
import type { JobList } from './useJobList.ts';

export const FitActions = ({ jobs }: { jobs: JobList }) => {
  const { selecting, selection, bulk } = jobs;
  const { count, all, some, onPage } = selection;
  if (!selecting && !bulk.report && !bulk.progress) return null;
  return (
    <footer className="tw-fit">
      {bulk.report && <BulkResult report={bulk.report} dismiss={bulk.dismiss} />}
      {selecting && (
        <div className="tw-tool-line">
          <label>
            <Checkbox
              checked={all}
              indeterminate={some && !all}
              disabled={!!bulk.progress || !jobs.page.length}
              onCheckedChange={jobs.toggleAll}
            />
            All shown
          </label>
          <output className="quiet">
            {bulk.progress
              ? 'Queuing ' + bulk.progress.done + ' of ' + bulk.progress.total
              : count + ' selected' + (count > onPage ? ' · ' + (count - onPage) + ' hidden' : '')}
          </output>
          <Button
            size="sm"
            variant="outline"
            onClick={bulk.evaluate}
            aria-label={'Evaluate fit for ' + count + (count === 1 ? ' job' : ' jobs')}
            disabled={!!bulk.progress || !count}
          >
            Evaluate fit
          </Button>
        </div>
      )}
    </footer>
  );
};
