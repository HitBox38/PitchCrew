import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import type { QueueNeedsEntry } from '@/QueuePage/types.ts';
import { QueueNeedsCard, waitingPauseNote } from '@/QueuePage/components/QueueNeedsCard.tsx';
import { QueueLine } from './QueueLine.tsx';

type Props = { entry: QueueNeedsEntry; data: Snapshot; attention: readonly AttentionItem[] };

// Review links open the exact ask. Keep queue-only controls for runtime and start blocks.
export const BlockedQueue = ({ entry, data, attention }: Props) => {
  const { queue, kind } = entry;
  const requests = attention.filter(
    (item) =>
      item.queueId === queue.id &&
      ((kind === 'blocked' && ['brief', 'verify', 'blocked'].includes(item.kind)) ||
        (kind === 'waiting' && item.kind === 'question') ||
        ((kind === 'failed' || kind === 'interrupted') && item.kind === 'failure')),
  );
  if (!requests.length) return <QueueNeedsCard entry={entry} data={data} />;
  const reason =
    kind === 'blocked'
      ? entry.detail
      : kind === 'waiting'
        ? 'Waiting for your answer'
        : kind === 'interrupted'
          ? 'Interrupted · ' + entry.detail
          : 'Failed · ' + entry.detail;
  const note =
    kind === 'waiting' && queue.paused ? reason + ' · ' + waitingPauseNote(queue) : reason;
  return <QueueLine {...{ data, queue, note, requests }} blocked={entry} />;
};
