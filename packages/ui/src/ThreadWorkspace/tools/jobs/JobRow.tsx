import { placeLabel } from '@/QueuePage/helpers.ts';
import type { KeyboardEvent } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { Checkbox } from '@pitchcrew/design-system/checkbox';
import { Bead } from '@/ClayInterface/components/Bead.tsx';
import { JobMenuTrigger } from '@/BoardPage/components/JobActionsMenu/components/JobMenuTrigger.tsx';
import type { TableRowModel } from '@/PipelineTable/types.ts';
import type { JobList } from './useJobList.ts';

type Props = { row: TableRowModel; jobs: JobList; working: boolean };

export const JobRow = ({ row: { card, stage, story }, jobs, working }: Props) => {
  const timing =
    story.kind === 'running' && story.meta && story.meta !== 'just started'
      ? 'running for ' + story.meta
      : story.position !== undefined
        ? placeLabel(story.position)
        : story.meta;
  const description = [story.agent, story.text, timing].filter(Boolean).join(' · ');
  const status =
    story.kind === 'asks'
      ? story.tone === 'rose'
        ? 'Failed'
        : 'Needs you'
      : story.live
        ? 'Working'
        : story.kind === 'idle'
          ? stage.label
          : story.text;
  const selected = jobs.selected.has(card.id);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const button = event.currentTarget;
    const item = button.closest('li');
    const next =
      event.key === 'j' || event.key === 'ArrowDown'
        ? item?.nextElementSibling
        : event.key === 'k' || event.key === 'ArrowUp'
          ? item?.previousElementSibling
          : null;
    if (next) next.querySelector<HTMLButtonElement>('.tw-job-open')?.focus();
    else if (event.key === 'x' && !event.repeat) jobs.toggle(card.id);
    else if (event.key === 'Escape' && jobs.selecting && !jobs.bulk.progress) jobs.cancel();
    else if (event.key === '/')
      button
        .closest('.tw-manager')
        ?.querySelector<HTMLInputElement>('input[type="search"]')
        ?.focus();
    else return;
    event.preventDefault();
  };
  return (
    <li
      className="tw-managed-job draggable-job"
      id={'board-job-' + card.id}
      data-board-job={card.id}
      data-card-state={card.state}
      data-selected={selected || undefined}
    >
      {jobs.selecting && (
        <Checkbox
          checked={selected}
          disabled={!!jobs.bulk.progress}
          aria-label={'Select ' + card.title + ' at ' + card.company}
          onCheckedChange={() => jobs.toggle(card.id)}
        />
      )}
      <Button
        className="tw-job-open"
        variant="ghost"
        onKeyDown={onKeyDown}
        aria-label={(jobs.selecting ? 'Toggle ' : 'Open ') + card.title + ' at ' + card.company}
        aria-pressed={jobs.selecting ? selected : undefined}
        aria-describedby={'tw-job-facts-' + card.id}
        onClick={() => (jobs.selecting ? jobs.toggle(card.id) : jobs.show(card.id))}
      >
        <span className="inline-flex" title={status}>
          <Bead
            size="sm"
            tone={story.kind === 'idle' ? stage.tone : story.tone}
            live={story.live}
          />
        </span>
        <span className="tw-job-summary">
          <strong>
            {card.company} · {card.title}
          </strong>
          <span id={'tw-job-facts-' + card.id} title={description}>
            {[stage.label, card.fit == null ? null : 'Fit ' + card.fit, description]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </Button>
      <JobMenuTrigger card={card} disabled={working} />
    </li>
  );
};
