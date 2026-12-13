import { ListChecks, Search } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Input } from '@pitchcrew/design-system/input';
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from '@pitchcrew/design-system/select';
import type { JobList } from './useJobList.ts';

import { useThreadFrame } from '../../context.ts';

export const ActivityFilter = ({ jobs }: { jobs: JobList }) => (
  <Select
    items={jobs.filters}
    value={jobs.activity}
    onValueChange={jobs.change}
    disabled={!!jobs.bulk.progress}
  >
    <SelectTrigger aria-label="Filter open jobs by activity">
      <SelectValue placeholder="Filter by activity" />
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false} align="start">
      {jobs.filters.map(({ value, label }) => (
        <SelectItem key={value} value={value}>
          {label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);
export const Filters = ({ jobs }: { jobs: JobList }) => {
  const { jobNav } = useThreadFrame();
  return (
    <div className="tw-tool-line tw-job-filters">
      <label className="search-input">
        <Search size={14} aria-hidden="true" />
        <Input
          id="tw-job-search"
          type="search"
          placeholder="Search jobs"
          aria-label="Search jobs"
          value={jobs.query}
          onChange={(event) => jobs.search(event.target.value)}
        />
      </label>
      {!jobNav && <ActivityFilter jobs={jobs} />}
      <output className="quiet">
        {jobs.count} {jobs.count === 1 ? 'job' : 'jobs'}
      </output>
      {!jobs.closed && (jobs.selecting || jobs.count > 0) && (
        <Button
          variant="ghost"
          size="sm"
          disabled={!!jobs.bulk.progress}
          aria-pressed={jobs.selecting}
          onClick={jobs.selecting ? jobs.cancel : jobs.select}
        >
          <ListChecks aria-hidden="true" />
          {jobs.selecting ? 'Cancel' : 'Select'}
        </Button>
      )}
    </div>
  );
};
