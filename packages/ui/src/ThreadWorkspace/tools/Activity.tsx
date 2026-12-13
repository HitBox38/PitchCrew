import { useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Activity as Pulse } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { ActivityFilters } from '@/ActivityPage/components/ActivityFilters.tsx';
import { ActivityRowBody } from '@/ActivityPage/components/ActivityRowBody.tsx';
import type { eventKindLabels } from '@/ActivityPage/constants.ts';
import { WorkspaceHeaderFact } from '@/App/components/WorkspaceHeaderSlots.tsx';
import {
  currentStatus,
  eventTone,
  filterEvents,
  groupByDay,
  pageSize,
} from '@/ActivityPage/history.ts';
import { Bead } from '@/ClayInterface/components/Bead.tsx';
import { clockLabel } from '@/lib/time.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { activityLookup } from './run-company.ts';
import { ToolEmpty } from './ToolEmpty.tsx';
import './activity.css';

export const Activity = () => {
  const data = useWorkspaceStore((state) => state.data);
  const { q = '', kind = 'all' } = useSearch({ from: '/activity' });
  const navigate = useNavigate({ from: '/activity' });
  const [limit, setLimit] = useState(pageSize);
  if (!data) return null;
  const lookup = activityLookup(data);
  const events = filterEvents(data.events, q, kind, lookup.search);
  const change = (query: string, next: string) => {
    setLimit(pageSize);
    const value = next === 'all' ? undefined : (next as keyof typeof eventKindLabels);
    void navigate({ search: { q: query || undefined, kind: value }, replace: true });
  };
  return (
    <>
      <WorkspaceHeaderFact>
        <output>{events.length + ' of ' + data.events.length + ' events'}</output>
      </WorkspaceHeaderFact>
      <div className="tw-tool-line tw-log-filters">
        <ActivityFilters query={q} kind={kind} change={change} />
      </div>
      <div className="tw-tool-scroll" key={kind + ':' + q}>
        <div className="tw-tool-column">
          {groupByDay(events.slice(0, limit)).map((day) => (
            <section key={day.key} aria-label={day.label}>
              <h2 className="tw-tool-label">{day.label}</h2>
              <ol className="tw-log">
                {day.events.map((event) => {
                  const tone = eventTone(event, currentStatus(event, data));
                  return (
                    <li key={event.id}>
                      <time dateTime={event.createdAt}>{clockLabel(event.createdAt)}</time>
                      <Bead tone={tone} size="sm" />
                      <ActivityRowBody event={event} data={data} context={lookup.context(event)} />
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
          {events.length > limit ? (
            <Button variant="outline" size="sm" onClick={() => setLimit(limit + pageSize)}>
              Show more · {events.length - limit} remaining
            </Button>
          ) : null}
          {!events.length ? (
            <ToolEmpty
              icon={Pulse}
              title={data.events.length ? 'No matching activity' : 'No activity yet'}
            >
              {q || kind !== 'all' ? (
                <Button variant="ghost" onClick={() => change('', 'all')}>
                  Clear filters
                </Button>
              ) : null}
            </ToolEmpty>
          ) : null}
        </div>
      </div>
    </>
  );
};
