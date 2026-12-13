import { durationLabel } from '@/lib/time.ts';
import { MessagesSquare, LoaderCircle } from 'lucide-react';
import { threadTime, type ThreadRow } from '../threads.ts';
export const ThreadMeta = ({
  row,
  now,
  grouped,
}: {
  row: ThreadRow;
  now: number;
  grouped?: boolean;
}) => {
  const { card, scope, updated, asks, working } = row;
  const failed = asks.some((a) => a.tone === 'rose');
  const approval = asks.some(
    (a) => a.kind === 'browser' || (a.kind === 'packet' && a.stage === 'approve'),
  );
  const label = asks[0]?.kind;
  const status =
    label === 'question'
      ? 'Question'
      : label === 'brief'
        ? 'Brief'
        : label === 'tracking'
          ? 'Confirm'
          : label === 'verify'
            ? 'Verify'
            : 'Needs you';
  return (
    <span className="tw-meta">
      {!card && <MessagesSquare size={13} aria-hidden="true" />}
      <span>{card ? row.title : scope}</span>
      {asks.length ? (
        <strong data-waiting="" data-failed={failed || undefined}>
          {failed ? 'Failed' : approval ? 'Approval' : status}
        </strong>
      ) : working && grouped ? (
        <>
          <LoaderCircle
            aria-hidden="true"
            className="tw-working spin motion-reduce:animate-none"
            size={14}
          />
          {row.startedAt ? (
            <time
              dateTime={row.startedAt}
              title={'Started ' + new Date(row.startedAt).toLocaleString()}
            >
              <span className="sr-only">Working · </span>
              {durationLabel(row.startedAt, now, 'compact')}
            </time>
          ) : (
            <span>Working</span>
          )}
        </>
      ) : working ? (
        <strong>
          <LoaderCircle className="spin motion-reduce:animate-none" size={12} />
          Working
        </strong>
      ) : row.queued ? (
        <strong>Queued</strong>
      ) : (
        <time dateTime={updated} title={'Updated ' + new Date(updated).toLocaleString()}>
          <span className="sr-only">Updated </span>
          {threadTime(updated, now)}
        </time>
      )}
    </span>
  );
};
