import type { ReactNode } from 'react';
import type { Card } from '@pitchcrew/core';
import { useJobHistory } from '@/components/CardDetails/hooks/useJobHistory.ts';
import { historySentence, splitJobHistory } from '@/components/CardDetails/history.ts';
import { JobOrigin } from '../jobs/JobOrigin.tsx';
import { timeAgo } from '@/lib/time.ts';
import { useThreadFrame } from '../context.ts';

export const JobTimeline = ({ card, children }: { card: Card; children?: ReactNode }) => {
  const {
    app: { data },
  } = useThreadFrame();
  const { events, loading } = useJobHistory(data, card);
  const { meaningful } = splitJobHistory(events);
  const activity = meaningful.filter((event) => !/^Added (.*) to the board$/.test(event.message));
  const name = (id: string) => data.roles.find((role) => role.id === id)?.name;
  return (
    <div className="tw-timeline">
      <JobOrigin card={card}>
        {loading && !events.length && <output>Opening activity…</output>}
        {activity.length > 0 && (
          <ol className="tw-job-events" aria-label="Job activity">
            {activity
              .slice(0, 6)
              .reverse()
              .map((event) => (
                <li key={event.id}>
                  <span className="clay-bead" data-size="sm" data-tone="done" aria-hidden="true" />
                  <span>{historySentence(event, name)}</span>
                  <time dateTime={event.createdAt}>{timeAgo(event.createdAt)}</time>
                </li>
              ))}
          </ol>
        )}
        {children}
      </JobOrigin>
    </div>
  );
};
