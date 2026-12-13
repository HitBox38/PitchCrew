import { useMemo, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { dropStages } from '@/board-stages.ts';
import { matchesJobQuery } from '@/BoardPage/helpers.ts';
import { queueStories } from '@/lib/queue-story.ts';
import { liveRunIndex } from '@/lib/live-runs.ts';
import { useClock } from '@/lib/time.ts';
import { pageSize, tableViews } from '@/PipelineTable/constants.ts';
import { selectionFacts, tableRows, tableView, togglePage } from '@/PipelineTable/helpers.ts';
import { useBulkFit } from '@/PipelineTable/hooks/useBulkFit.ts';
import { useThreadFrame } from '../../context.ts';

const filters = tableViews.map(({ id, label }) => ({
  value: id,
  label: id === 'all' ? 'All activity' : label,
}));

export const useJobList = () => {
  const {
    app: { data, attention },
    rows: threads,
    open,
  } = useThreadFrame();
  const { view } = useSearch({ from: '/pipeline' });
  const navigate = useNavigate({ from: '/pipeline' });
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const stage = dropStages.find((entry) => entry.id === view);
  const saved = tableView(view);
  const filter = stage?.id ?? saved;
  const closed = filter === 'closed';
  const [limit, setLimit] = useState(pageSize);
  const now = useClock() * 30_000;
  const stories = useMemo(
    () => queueStories(data, attention, liveRunIndex(data), now),
    [data, attention, now],
  );
  const jobs = useMemo(
    () => tableRows(data, attention, stories, closed),
    [data, attention, stories, closed],
  );
  const matches = useMemo(
    () =>
      jobs.filter(
        ({ card, views }) =>
          (stage ? stage.states.includes(card.state) : views.includes(saved)) &&
          matchesJobQuery(card, query),
      ),
    [jobs, stage, saved, query],
  );
  const page = matches.slice(0, limit);
  const ids = page.map(({ card }) => card.id);
  const known = new Set(jobs.map(({ card }) => card.id));
  const selected = closed ? [] : picks.filter((id) => known.has(id));
  const selection = selectionFacts(selected, ids, new Set(matches.map(({ card }) => card.id)));
  const bulk = useBulkFit({
    rows: jobs,
    selected,
    deselect: (settled) => setPicks((picks) => picks.filter((id) => !settled.has(id))),
  });
  const change = (value: string | null) => {
    if (!value) return;
    if (value === 'closed') {
      setPicks([]);
      setSelecting(false);
    }
    setLimit(pageSize);
    void navigate({ search: { view: value === 'all' ? undefined : value }, replace: true });
  };
  return {
    filters,
    activity: stage || closed ? null : saved,
    filter,
    change,
    closed,
    onlyClosed: filter === 'all' && jobs.length === 0 && !query,
    query,
    search: (value: string) => {
      setQuery(value);
      setLimit(pageSize);
    },
    reset: () => {
      setQuery('');
      change('all');
    },
    page,
    count: matches.length,
    more: () => setLimit((shown) => shown + pageSize),
    selecting: selecting && !closed,
    selection,
    selected: new Set(selected),
    bulk,
    select: () => setSelecting(true),
    cancel: () => {
      setSelecting(false);
      setPicks([]);
    },
    toggle: (id: string) => {
      if (closed || bulk.progress) return;
      setSelecting(true);
      setPicks((picks) =>
        picks.includes(id) ? picks.filter((pick) => pick !== id) : [...picks, id],
      );
    },
    toggleAll: () => setPicks((picks) => togglePage(picks, ids, selection.all)),
    show: (id: string) => {
      const row = threads.find((thread) => thread.card?.id === id);
      if (row) void open(row);
    },
  };
};
export type JobList = ReturnType<typeof useJobList>;
