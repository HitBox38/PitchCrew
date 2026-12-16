import { Fragment } from 'react';
import { durationLabel } from '@/lib/time.ts';
import { LoaderCircle } from 'lucide-react';
import { threadTime, type ThreadRow } from '../threads.ts';
import { useMinute } from './clock.ts';
import { askStatus } from './status.ts';

/** Minute-precision labels subscribe on their own, so the row around them stays memoized. */
const Ago = ({ date }: { date: string }) => {
  const now = useMinute();
  return (
    <time dateTime={date} title={'Updated ' + new Date(date).toLocaleString()}>
      <span className="sr-only">Updated </span>
      {threadTime(date, now)}
    </time>
  );
};

const Elapsed = ({ since }: { since: string }) => {
  const now = useMinute();
  return (
    <time dateTime={since} title={'Started ' + new Date(since).toLocaleString()}>
      <span className="sr-only"> working for </span>
      {durationLabel(since, now, 'compact')}
    </time>
  );
};

/** The row's one most useful fact: what the user owes, who is working, or when it last moved. */
const RowStatus = ({ row }: { row: ThreadRow }) => {
  const status = askStatus(row.asks);
  return (
    <span className="tw-status">
      {status ? (
        <strong data-waiting="" data-failed={status.failed || undefined} title={status.summary}>
          {status.label}
          {status.more > 0 && <span className="tw-more">+{status.more}</span>}
        </strong>
      ) : row.working ? (
        <>
          <LoaderCircle
            aria-hidden="true"
            className="tw-working spin motion-reduce:animate-none"
            size={13}
          />
          {row.runner && <span className="tw-runner">{row.runner}</span>}
          {row.startedAt ? <Elapsed since={row.startedAt} /> : <span>Working</span>}
        </>
      ) : row.queued ? (
        <span className="tw-queued">Queued</span>
      ) : (
        <Ago date={row.updated} />
      )}
    </span>
  );
};

/** Two lines: who or what, with its one status fact; then the role and stage, or the agents. */
export const ThreadMeta = ({ row }: { row: ThreadRow }) => {
  const { card, scope, title, detail } = row;
  const details = card ? [card.title, detail] : [scope, detail !== 'Direct' && detail];
  return (
    <>
      <span className="tw-row-head">
        {row.unread && <span className="tw-unread" aria-hidden="true" />}
        <span className="tw-row-name">
          {row.unread && <span className="sr-only">Unread </span>}
          {card ? scope : title}
        </span>
        <RowStatus row={row} />
      </span>
      <span className="tw-meta">
        {details.filter(Boolean).map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <span aria-hidden="true">·</span>}
            <span>{part}</span>
          </Fragment>
        ))}
      </span>
    </>
  );
};
